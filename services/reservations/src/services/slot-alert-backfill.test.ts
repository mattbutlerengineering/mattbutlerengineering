import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReservationHold } from "@mbe/types";
import { getCurrentVenueId } from "./venue-context-store.js";
import {
  createDefaultSlotAlertService,
  slotAlertExpiryJobId,
  type SlotAlertExpiryRequest,
  createSlotAlertService,
  expireAndCascadeSlotAlerts,
  formatMinutesLabel,
  matchesSlotAlert,
  SLOT_ALERT_HOLD_DURATION_MINUTES,
  type PeekedHoldSlot,
  type SlotAlertRecord,
  type SlotAlertServiceDeps,
  type SlotAlertStore,
} from "./slot-alert-backfill.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { holdService } from "./hold.js";

const slotAlertTable = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("./database.js", () => ({
  prisma: {
    slotAlert: slotAlertTable,
    venue: { findUnique: vi.fn() },
    table: { findUnique: vi.fn() },
    reservationHold: { findUnique: vi.fn() },
  },
}));

function makeInMemoryStore(initial: SlotAlertRecord[] = []): SlotAlertStore & {
  rows: Map<string, SlotAlertRecord>;
} {
  const rows = new Map<string, SlotAlertRecord>(initial.map((r) => [r.id, { ...r }]));
  let seq = initial.length + 1;

  return {
    rows,
    async findDuplicateWaiting(venueId, input) {
      for (const row of rows.values()) {
        if (
          row.venueId === venueId &&
          row.status === "WAITING" &&
          row.date === input.date &&
          row.windowStartMin === input.windowStartMin &&
          row.windowEndMin === input.windowEndMin &&
          row.partySize === input.partySize
        ) {
          const emailMatch =
            input.guestEmail &&
            row.guestEmail &&
            row.guestEmail.toLowerCase() === input.guestEmail.toLowerCase();
          const phoneMatch = input.guestPhone && row.guestPhone === input.guestPhone;
          if (emailMatch || phoneMatch) return { ...row };
        }
      }
      return null;
    },
    async create(data) {
      const now = new Date();
      const rec: SlotAlertRecord = {
        id: `alert-${seq++}`,
        venueId: data.venueId,
        date: data.date,
        windowStartMin: data.windowStartMin,
        windowEndMin: data.windowEndMin,
        partySize: data.partySize,
        guestName: data.guestName,
        guestPhone: data.guestPhone,
        guestEmail: data.guestEmail,
        ...(data.locale ? { locale: data.locale } : {}),
        status: "WAITING",
        claimToken: null,
        holdId: null,
        offeredStartTime: null,
        offeredTableId: null,
        notifiedAt: null,
        expiresAt: null,
        notificationConsentAt: data.notificationConsentAt ?? null,
        declinedAt: null,
        manageTokenHash: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(rec.id, rec);
      return { ...rec };
    },
    async setManageTokenHash(id, manageTokenHash) {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, manageTokenHash });
    },
    async findById(id) {
      const row = rows.get(id);
      return row ? { ...row } : null;
    },
    async findWaitingForDate(venueId, date) {
      return [...rows.values()]
        .filter((r) => r.venueId === venueId && r.date === date && r.status === "WAITING")
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => ({ ...r }));
    },
    async findByClaimToken(claimKey) {
      const byClaim = new Map<string, SlotAlertRecord>();
      for (const row of rows.values()) {
        if (row.claimToken) byClaim.set(row.claimToken, row);
      }
      const match = byClaim.get(claimKey);
      return match ? { ...match } : null;
    },
    async markNotified(id, data) {
      const row = rows.get(id);
      if (!row || row.status !== "WAITING") return null;
      const updated: SlotAlertRecord = {
        ...row,
        status: "NOTIFIED",
        claimToken: data.claimToken,
        holdId: data.holdId,
        offeredStartTime: data.offeredStartTime,
        offeredTableId: data.offeredTableId,
        notifiedAt: data.notifiedAt,
        expiresAt: data.expiresAt,
        updatedAt: data.notifiedAt,
      };
      rows.set(id, updated);
      return { ...updated };
    },
    async revertNotified(id, claimToken) {
      const row = rows.get(id);
      if (!row || row.status !== "NOTIFIED" || row.claimToken !== claimToken) return false;
      rows.set(id, {
        ...row,
        status: "WAITING",
        claimToken: null,
        holdId: null,
        offeredStartTime: null,
        offeredTableId: null,
        notifiedAt: null,
        expiresAt: null,
      });
      return true;
    },
    async markClaimed(id) {
      const row = rows.get(id);
      if (!row || row.status !== "NOTIFIED") return null;
      const updated: SlotAlertRecord = { ...row, status: "CLAIMED" };
      rows.set(id, updated);
      return { ...updated };
    },
    async markClaimedByHoldId(venueId, holdId) {
      let count = 0;
      const matched: SlotAlertRecord[] = [];
      for (const [id, row] of rows.entries()) {
        if (row.venueId === venueId && row.holdId === holdId && row.status === "NOTIFIED") {
          const updated = { ...row, status: "CLAIMED" as const };
          rows.set(id, updated);
          matched.push(updated);
          count += 1;
        }
      }
      for (const m of matched) {
        for (const [id, row] of rows.entries()) {
          if (
            id !== m.id &&
            row.venueId === m.venueId &&
            row.date === m.date &&
            row.status === "WAITING"
          ) {
            const emailMatch =
              m.guestEmail &&
              row.guestEmail &&
              row.guestEmail.toLowerCase() === m.guestEmail.toLowerCase();
            const phoneMatch = m.guestPhone && row.guestPhone === m.guestPhone;
            if (emailMatch || phoneMatch) {
              rows.set(id, { ...row, status: "CANCELLED" });
            }
          }
        }
      }
      return count;
    },
    async markCancelled(id, data) {
      const row = rows.get(id);
      if (!row || !data.expectedStatuses.includes(row.status)) return null;
      const previousStatus = row.status;
      const updated: SlotAlertRecord = {
        ...row,
        status: "CANCELLED",
        claimToken: null,
        ...(data.declinedAt ? { declinedAt: data.declinedAt } : {}),
      };
      rows.set(id, updated);
      return { alert: { ...updated }, previousStatus };
    },
    async expirePastDates(venueId, todayDate) {
      let count = 0;
      for (const [id, row] of rows.entries()) {
        if (row.venueId === venueId && row.status === "WAITING" && row.date < todayDate) {
          rows.set(id, { ...row, status: "EXPIRED" });
          count += 1;
        }
      }
      return count;
    },
    async suppressWaitingForGuest(venueId, date, input) {
      let count = 0;
      for (const [id, row] of rows.entries()) {
        if (
          id !== input.excludeAlertId &&
          row.venueId === venueId &&
          row.date === date &&
          row.status === "WAITING"
        ) {
          const emailMatch =
            input.guestEmail &&
            row.guestEmail &&
            row.guestEmail.toLowerCase() === input.guestEmail.toLowerCase();
          const phoneMatch = input.guestPhone && row.guestPhone === input.guestPhone;
          if (emailMatch || phoneMatch) {
            rows.set(id, { ...row, status: "CANCELLED" });
            count += 1;
          }
        }
      }
      return count;
    },
    async markExpired(id) {
      const row = rows.get(id);
      if (!row || row.status !== "NOTIFIED") return null;
      const updated: SlotAlertRecord = { ...row, status: "EXPIRED" };
      rows.set(id, updated);
      return { ...updated };
    },
    async findExpiredNotified(venueId, now) {
      return [...rows.values()]
        .filter(
          (r) =>
            r.venueId === venueId &&
            r.status === "NOTIFIED" &&
            r.expiresAt !== null &&
            r.expiresAt <= now
        )
        .sort((a, b) => (a.expiresAt?.getTime() ?? 0) - (b.expiresAt?.getTime() ?? 0))
        .map((r) => ({ ...r }));
    },
  };
}

function makeAlert(overrides: Partial<SlotAlertRecord> = {}): SlotAlertRecord {
  return {
    id: "alert-1",
    venueId: "venue-1",
    date: "2026-07-18",
    windowStartMin: 18 * 60,
    windowEndMin: 20 * 60,
    partySize: 4,
    guestName: "Alex Rivera",
    guestPhone: "+15551234567",
    guestEmail: "alex@example.com",
    status: "WAITING",
    claimToken: null,
    holdId: null,
    offeredStartTime: null,
    offeredTableId: null,
    notifiedAt: null,
    expiresAt: null,
    createdAt: new Date("2026-07-10T10:00:00.000Z"),
    updatedAt: new Date("2026-07-10T10:00:00.000Z"),
    ...overrides,
  };
}

describe("matchesSlotAlert", () => {
  it("matches WAITING alerts whose date, capacity, and inclusive window cover the slot", () => {
    const alert = makeAlert({ windowStartMin: 1080, windowEndMin: 1200, partySize: 4 });
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1080, capacity: 4 })).toBe(true);
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1140, capacity: 6 })).toBe(true);
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1200, capacity: 4 })).toBe(true);
  });

  it("rejects mismatched date, insufficient capacity, outside window, or non-WAITING status", () => {
    const alert = makeAlert({ windowStartMin: 1080, windowEndMin: 1200, partySize: 4 });
    expect(matchesSlotAlert(alert, { date: "2026-07-19", slotMin: 1140, capacity: 4 })).toBe(false);
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1140, capacity: 2 })).toBe(false);
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1079, capacity: 4 })).toBe(false);
    expect(matchesSlotAlert(alert, { date: "2026-07-18", slotMin: 1201, capacity: 4 })).toBe(false);
    expect(
      matchesSlotAlert(
        { ...alert, status: "NOTIFIED" },
        { date: "2026-07-18", slotMin: 1140, capacity: 4 }
      )
    ).toBe(false);
  });

  it("counts after-midnight slots (past 1440) only for a window that runs to the end of the day (#14638)", () => {
    const toEnd = makeAlert({ windowStartMin: 1080, windowEndMin: 1440 });
    const evening = makeAlert({ windowStartMin: 1080, windowEndMin: 1200 });
    const slot = { date: "2026-07-18", slotMin: 1440 + 30, capacity: 4 };
    expect(matchesSlotAlert(toEnd, slot)).toBe(true);
    expect(matchesSlotAlert(evening, slot)).toBe(false);
  });

  it("formats minutes into 12-hour labels", () => {
    expect(formatMinutesLabel(1140)).toBe("7:00 PM");
    expect(formatMinutesLabel(0)).toBe("12:00 AM");
    expect(formatMinutesLabel(750)).toBe("12:30 PM");
  });
});

describe("createSlotAlertService", () => {
  const fixedNow = new Date("2026-07-15T15:00:00.000Z");
  const holds = new Map<string, ReservationHold>();
  let holdSeq = 1;

  const sendEmail = vi.fn().mockResolvedValue(undefined);
  const sendSms = vi.fn().mockResolvedValue(undefined);
  const scheduleExpiry = vi.fn().mockResolvedValue(undefined);
  const releaseHold = vi.fn(async (holdId: string) => holds.delete(holdId));
  const createHold = vi.fn(
    async (
      input: {
        venueId: string;
        date: string;
        time: string;
        partySize: number;
        tableId?: string;
        holdDurationMinutes: number;
      },
      sessionId: string,
      options?: { waiveUpgradeFee?: boolean }
    ) => {
      const id = `hold-${holdSeq++}`;
      const start = new Date(input.time);
      const hold: ReservationHold = {
        id,
        venueId: input.venueId,
        tableId: input.tableId ?? "table-1",
        date: input.date,
        startTime: start.toISOString(),
        endTime: new Date(start.getTime() + 90 * 60 * 1000).toISOString(),
        partySize: input.partySize,
        sessionId,
        expiresAt: new Date(
          fixedNow.getTime() + input.holdDurationMinutes * 60 * 1000
        ).toISOString(),
        createdAt: fixedNow.toISOString(),
        ...(options?.waiveUpgradeFee ? {} : { upgradeFeeCents: 2500 }),
      };
      holds.set(id, hold);
      return { success: true as const, hold };
    }
  );

  const watchHold = vi.fn().mockResolvedValue(undefined);

  function buildService(
    store: SlotAlertStore,
    options: {
      nowRef?: { value: Date };
      ianaTimezone?: string;
      smsConfigured?: boolean;
      listOpenTimes?: SlotAlertServiceDeps["listOpenTimes"];
      voidHoldDeposit?: (holdId: string, venueId: string) => Promise<boolean>;
      revalidateAvailability?: (input: {
        venueId: string;
        date: string;
        startTime: string;
        endTime: string;
        partySize: number;
        tableId: string;
        holdId: string;
        now: Date;
      }) => Promise<boolean>;
    } = {}
  ) {
    const nowRef = options.nowRef ?? { value: fixedNow };
    const ianaTimezone = options.ianaTimezone ?? "UTC";
    return createSlotAlertService({
      store,
      getVenue: vi.fn().mockResolvedValue({
        id: "venue-1",
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone,
        phoneCountry: "US",
      }),
      getTableMaxCovers: vi.fn().mockResolvedValue(4),
      createHold,
      getHoldById: async (id) => holds.get(id) ?? null,
      peekHold: async (id): Promise<PeekedHoldSlot | null> => {
        const h = holds.get(id);
        return h
          ? {
              id: h.id,
              venueId: h.venueId,
              tableId: h.tableId,
              date: h.date,
              startTime: h.startTime,
              partySize: h.partySize,
              sessionId: h.sessionId,
              expiresAt: new Date(h.expiresAt),
            }
          : null;
      },
      releaseHold,
      ...(options.voidHoldDeposit ? { voidHoldDeposit: options.voidHoldDeposit } : {}),
      ...(options.listOpenTimes ? { listOpenTimes: options.listOpenTimes } : {}),
      ...(options.revalidateAvailability
        ? { revalidateAvailability: options.revalidateAvailability }
        : {}),
      scheduleExpiry,
      sendEmail,
      ...(options.smsConfigured === false ? {} : { sendSms }),
      watchHold,
      claimBaseUrl: "https://eat-sheet.com",
      now: () => nowRef.value,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    holds.clear();
    holdSeq = 1;
  });

  it("rejects past dates in the venue timezone", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store, { ianaTimezone: "America/New_York" });

    const res = await service.createAlert("venue-1", {
      date: "2026-07-14",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      notificationConsentAt: fixedNow.toISOString(),
    });

    expect(res).toEqual({ ok: false, reason: "past_date" });
    expect(store.rows.size).toBe(0);
  });

  it("knows a guest who typed their phone with and without the country code (#14931)", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store);
    const signUp = (guestPhone: string) =>
      service.createAlert("venue-1", {
        date: "2026-07-18",
        windowStartMin: 1080,
        windowEndMin: 1200,
        partySize: 2,
        guestName: "Jane Doe",
        guestPhone,
        notificationConsentAt: fixedNow.toISOString(),
      });

    await signUp("(415) 555-0123");
    const second = await signUp("+1 415 555 0123");

    expect(second).toMatchObject({ ok: true, deduplicated: true });
    expect([...store.rows.values()].map((row) => row.guestPhone)).toEqual(["+14155550123"]);
  });

  it("deduplicates identical WAITING alerts across normalized emails and formatted phone digits", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store);

    const first = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestName: "Jane Doe",
      guestEmail: "Jane@Example.com",
      guestPhone: "+1 (555) 234-5678",
      notificationConsentAt: fixedNow.toISOString(),
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.deduplicated).toBe(false);
    expect(first.alert.guestPhone).toBe("+15552345678");

    const secondByPhone = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestName: "Jane Doe",
      guestPhone: "+1-555-234-5678",
      notificationConsentAt: fixedNow.toISOString(),
    });
    expect(secondByPhone.ok).toBe(true);
    if (!secondByPhone.ok) return;
    expect(secondByPhone.deduplicated).toBe(true);
    expect(secondByPhone.alert.id).toBe(first.alert.id);
    expect(store.rows.size).toBe(1);
  });

  describe("a booking that started outside the guest's window (#14894)", () => {
    const at = (time: string) => `2026-07-18T${time}:00.000Z`;
    const open = (...times: string[]) =>
      vi.fn(async () => times.map((time) => ({ time: at(time), tableIds: ["table-7"] })));
    /** 7:00 PM to 9:00 PM. */
    const prime = (overrides: Partial<SlotAlertRecord> = {}) =>
      makeAlert({ windowStartMin: 19 * 60, windowEndMin: 21 * 60, ...overrides });
    const early = (overrides: Partial<SlotAlertRecord> = {}) =>
      makeAlert({ windowStartMin: 17 * 60, windowEndMin: 19 * 60 - 1, ...overrides });
    /** A party of four leaves table 7, booked from 6:45 PM to 8:15 PM. */
    const cancelled = {
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: at("18:45"),
      endTime: at("20:15"),
      tableId: "table-7",
      partySize: 4,
    };

    it("offers the first time in their window that the booking was in the way of", async () => {
      const service = buildService(makeInMemoryStore([prime()]), {
        listOpenTimes: open("18:45", "19:00", "19:15"),
      });

      const result = await service.backfillCancelledReservation(cancelled);

      expect(result).toMatchObject({
        matched: true,
        hold: { startTime: at("19:00"), tableId: "table-7" },
      });
      expect(sendEmail.mock.calls[0]![0].html).toContain("7:00 PM");
    });

    it("keeps to who has waited longest, whichever time each is offered", async () => {
      const service = buildService(
        makeInMemoryStore([
          early({ id: "later", createdAt: new Date("2026-07-11T10:00:00.000Z") }),
          prime({ id: "first" }),
        ]),
        { listOpenTimes: open("18:45", "19:00") }
      );

      const result = await service.backfillCancelledReservation(cancelled);

      expect(result).toMatchObject({ alert: { id: "first" } });
    });

    it.each([
      ["when nothing in the window can be booked", open("18:45")],
      ["for a time the booking was never in the way of", open("20:15", "20:30")],
      [
        "for a time that only another table can take",
        vi.fn(async () => [{ time: at("19:00"), tableIds: ["table-9"] }]),
      ],
    ])("offers nothing %s", async (_case, listOpenTimes) => {
      const service = buildService(makeInMemoryStore([prime()]), { listOpenTimes });

      expect(await service.backfillCancelledReservation(cancelled)).toEqual({ matched: false });
      expect(createHold).not.toHaveBeenCalled();
    });

    it("still offers the freed time to the next guest when the open times can't be read", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const service = buildService(
        makeInMemoryStore([
          prime({ id: "first" }),
          early({ id: "next", createdAt: new Date("2026-07-11T10:00:00.000Z") }),
        ]),
        { listOpenTimes: vi.fn().mockRejectedValue(new Error("down")) }
      );

      expect(await service.backfillCancelledReservation(cancelled)).toMatchObject({
        alert: { id: "next" },
      });
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();
    });

    it("passes an offer that runs out to a guest waiting for a nearby time", async () => {
      const nowRef = { value: fixedNow };
      const store = makeInMemoryStore([
        early({ id: "first" }),
        prime({ id: "next", createdAt: new Date("2026-07-11T10:00:00.000Z") }),
      ]);
      const service = buildService(store, { nowRef, listOpenTimes: open("18:45", "19:00") });
      expect(await service.backfillCancelledReservation(cancelled)).toMatchObject({
        alert: { id: "first" },
      });

      nowRef.value = new Date(fixedNow.getTime() + 16 * 60_000);
      const outcome = await service.handleAlertExpiry("venue-1", "first");

      expect(outcome).toEqual({ expired: true, cascaded: true });
      expect(await store.findById("next")).toMatchObject({ status: "NOTIFIED" });
    });

    it("reaches every guest the booking was in the way of, however far from the first offer", async () => {
      const nowRef = { value: fixedNow };
      const store = makeInMemoryStore([
        makeAlert({ id: "first", windowStartMin: 0, windowEndMin: 17 * 60 }),
        prime({ id: "next", createdAt: new Date("2026-07-11T10:00:00.000Z") }),
      ]);
      const service = buildService(store, { nowRef, listOpenTimes: open("16:00", "21:00") });
      const long = { ...cancelled, endTime: at("21:30") };
      expect(await service.backfillCancelledReservation(long)).toMatchObject({
        alert: { id: "first" },
      });

      nowRef.value = new Date(fixedNow.getTime() + 16 * 60_000);
      await service.handleAlertExpiry("venue-1", "first");

      expect(await store.findById("next")).toMatchObject({
        status: "NOTIFIED",
        offeredStartTime: new Date(at("21:00")),
      });
    });

    it("tries a waiting guest's other times before moving on, when the freed one can't be held", async () => {
      const refuse = { success: false as const, reason: "table_conflict" as const };
      const hold = createHold.getMockImplementation()!;
      createHold.mockImplementation(async (input, sessionId, holdOptions) =>
        input.time === at("18:45") ? (refuse as never) : await hold(input, sessionId, holdOptions)
      );
      const service = buildService(
        makeInMemoryStore([
          makeAlert({ id: "first", windowStartMin: 17 * 60, windowEndMin: 21 * 60 }),
          makeAlert({
            id: "next",
            windowStartMin: 17 * 60,
            windowEndMin: 18 * 60,
            createdAt: new Date("2026-07-11T10:00:00.000Z"),
          }),
        ]),
        { listOpenTimes: open("17:00", "17:15") }
      );

      const result = await service.backfillCancelledReservation(cancelled);
      createHold.mockImplementation(hold);

      expect(result).toMatchObject({
        alert: { id: "first", offeredStartTime: new Date(at("17:00")) },
      });
    });

    it("offers a later time when the booking is cancelled after it should have started", async () => {
      const service = buildService(makeInMemoryStore([prime({ windowStartMin: 18 * 60 })]), {
        nowRef: { value: new Date(at("18:50")) },
        listOpenTimes: open("18:45", "19:00"),
      });

      expect(await service.backfillCancelledReservation(cancelled)).toMatchObject({
        alert: { offeredStartTime: new Date(at("19:00")) },
      });
      expect(createHold).toHaveBeenCalledOnce();
    });

    it("passes on an offer that runs out after its own time has started", async () => {
      const nowRef = { value: new Date(at("18:40")) };
      const store = makeInMemoryStore([
        early({ id: "first" }),
        prime({ id: "next", createdAt: new Date("2026-07-11T10:00:00.000Z") }),
      ]);
      const service = buildService(store, { nowRef, listOpenTimes: open("18:45", "19:00") });
      expect(await service.backfillCancelledReservation(cancelled)).toMatchObject({
        alert: { id: "first" },
      });
      const offer = (await store.findById("first"))!;
      store.rows.set("first", { ...offer, expiresAt: new Date(at("18:55")) });

      nowRef.value = new Date(at("18:56"));
      expect(await service.handleAlertExpiry("venue-1", "first")).toEqual({
        expired: true,
        cascaded: true,
      });
      expect(await store.findById("next")).toMatchObject({
        offeredStartTime: new Date(at("19:00")),
      });
    });

    it("passes on a declined offer the same way", async () => {
      const store = makeInMemoryStore([prime({ id: "next" })]);
      const service = buildService(store, { listOpenTimes: open("18:45", "19:00") });
      const created = await service.createAlert("venue-1", {
        date: "2026-07-18",
        windowStartMin: 17 * 60,
        windowEndMin: 18 * 60 + 45,
        partySize: 4,
        guestName: "Sam",
        guestEmail: "sam@example.com",
        notificationConsentAt: fixedNow.toISOString(),
      });
      if (!created.ok) throw new Error("alert refused");
      await store.markNotified(created.alert.id, {
        claimToken: "claim-sam",
        holdId: "gone",
        offeredStartTime: new Date(at("18:45")),
        offeredTableId: "table-7",
        notifiedAt: fixedNow,
        expiresAt: new Date(fixedNow.getTime() + 15 * 60_000),
      });

      const declined = await service.declineByManageToken(
        "venue-1",
        created.alert.id,
        created.manageToken!
      );

      expect(declined).toMatchObject({ ok: true, cascaded: true });
    });

    it("checks only its own start time for a released hold, which has no end time here", async () => {
      const listOpenTimes = open("18:45", "19:00");
      const service = buildService(makeInMemoryStore([prime()]), { listOpenTimes });

      const { endTime: _endTime, ...hold } = cancelled;
      expect(await service.backfillCancelledReservation(hold)).toEqual({ matched: false });
      expect(listOpenTimes).not.toHaveBeenCalled();
    });
  });

  it("backfills a cancelled reservation with waiveUpgradeFee: true, persists offered slot, schedules expiry, and notifies FIFO", async () => {
    const firstAlert = makeAlert({
      id: "alert-first",
      guestName: "First Diner",
      guestEmail: "first@example.com",
      guestPhone: "+15550001111",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const secondAlert = makeAlert({
      id: "alert-second",
      guestName: "Second Diner",
      guestEmail: "second@example.com",
      guestPhone: "+15550002222",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([secondAlert, firstAlert]);
    const service = buildService(store);

    const res = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });

    expect(res.matched).toBe(true);
    if (!res.matched) return;

    expect(res.alert.id).toBe("alert-first");
    expect(res.alert.status).toBe("NOTIFIED");
    expect(res.alert.claimToken).toBeTruthy();
    expect(res.alert.holdId).toBe(res.hold.id);
    expect(res.alert.offeredStartTime?.toISOString()).toBe("2026-07-18T19:00:00.000Z");
    expect(res.alert.offeredTableId).toBe("table-7");
    expect(res.hold.upgradeFeeCents).toBeUndefined();
    expect(createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: "venue-1",
        date: "2026-07-18",
        time: "2026-07-18T19:00:00.000Z",
        partySize: 4,
        tableId: "table-7",
        holdDurationMinutes: SLOT_ALERT_HOLD_DURATION_MINUTES,
      }),
      expect.any(String),
      { waiveUpgradeFee: true }
    );
    expect(scheduleExpiry).toHaveBeenCalledWith({
      alertId: "alert-first",
      venueId: "venue-1",
      claimToken: expect.any(String),
      delayMs: SLOT_ALERT_HOLD_DURATION_MINUTES * 60 * 1000,
    });
    expect(res.claimUrl).toBe(
      `https://eat-sheet.com/v/the-oak-table?claim=${res.alert.claimToken}`
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "first@example.com",
        html: expect.stringContaining(res.claimUrl),
      })
    );
    expect(sendSms).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "+15550001111",
        body: expect.stringContaining(res.claimUrl),
      })
    );
    expect(store.rows.get("alert-second")?.status).toBe("WAITING");
  });

  it("matches cancelled slots using the venue's non-UTC IANA timezone (America/New_York)", async () => {
    // 2026-07-18T23:00:00Z is 7:00 PM EDT (minute 1140) in America/New_York.
    const alert = makeAlert({
      id: "alert-ny",
      date: "2026-07-18",
      windowStartMin: 18 * 60 + 30,
      windowEndMin: 20 * 60,
    });
    const store = makeInMemoryStore([alert]);
    const service = buildService(store, { ianaTimezone: "America/New_York" });

    const res = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T23:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });

    expect(res.matched).toBe(true);
    expect(sendSms).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("on Saturday, July 18, 2026 at 7:00 PM"),
      })
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining("on Saturday, July 18, 2026 at 7:00 PM"),
      })
    );
  });

  it.each([
    [
      "es-MX",
      "Se liberó una mesa en The Oak Table",
      [
        "Hola, ",
        "mesa para 4 personas",
        "sábado, 18 de julio de 2026, 7:00 pm",
        "Reservar la mesa",
      ],
      "The Oak Table: hay una mesa libre para 4 personas, sabado, 18 de julio de 2026, 7:00 pm.",
    ],
    [
      "fr-CA",
      "Une table vient de se libérer chez The Oak Table",
      ["Bonjour ", "pour 4 personnes", "samedi 18 juillet 2026 à 19 h 00", "Réserver la table"],
      "The Oak Table : une table pour 4 personnes s'est libérée, samedi 18 juillet 2026 à 19 h 00.",
    ],
  ])(
    "stores a %s guest's language and writes the offer in it (#14763)",
    async (locale, subject, inEmail, sms) => {
      const store = makeInMemoryStore();
      const service = buildService(store, { ianaTimezone: "America/New_York" });
      await service.createAlert("venue-1", {
        date: "2026-07-18",
        windowStartMin: 1080,
        windowEndMin: 1200,
        partySize: 4,
        guestName: "Ana",
        guestPhone: "+15550001111",
        guestEmail: "ana@example.com",
        notificationConsentAt: "2026-07-10T12:00:00.000Z",
        locale,
      });
      expect([...store.rows.values()][0]?.locale).toBe(locale);

      await service.backfillCancelledReservation({
        venueId: "venue-1",
        date: "2026-07-18",
        startTime: "2026-07-18T23:00:00.000Z",
        tableId: "table-7",
        partySize: 4,
      });

      const email = sendEmail.mock.calls[0]![0] as { subject: string; html: string };
      expect(email.subject).toBe(subject);
      for (const text of inEmail) expect(email.html).toContain(text);
      expect(sendSms.mock.calls[0]![0].body).toContain(sms);
    }
  );

  const freedSlot = {
    venueId: "venue-1",
    date: "2026-07-18",
    startTime: "2026-07-18T19:00:00.000Z",
    tableId: "table-7",
    partySize: 4,
  };

  it("takes no hold for a phone-only alert when SMS is unconfigured (#14087)", async () => {
    const store = makeInMemoryStore([makeAlert({ guestEmail: null })]);
    const service = buildService(store, { smsConfigured: false });

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res).toEqual({ matched: false });
    expect(createHold).not.toHaveBeenCalled();
    expect(store.rows.get("alert-1")?.status).toBe("WAITING");
  });

  it("offers the table to the next reachable candidate when SMS is unconfigured (#14087)", async () => {
    const phoneOnly = makeAlert({
      id: "alert-1",
      guestEmail: null,
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const reachable = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([phoneOnly, reachable]);
    const service = buildService(store, { smsConfigured: false });

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res).toMatchObject({ matched: true, alert: { id: "alert-2" } });
    expect(createHold).toHaveBeenCalledTimes(1);
    expect(store.rows.get("alert-1")?.status).toBe("WAITING");
  });

  it("matches nobody and takes no hold when every candidate is unreachable (#14087)", async () => {
    const store = makeInMemoryStore([
      makeAlert({ id: "alert-1", guestEmail: null }),
      makeAlert({ id: "alert-2", guestEmail: null, guestPhone: null }),
    ]);
    const service = buildService(store, { smsConfigured: false });

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res).toEqual({ matched: false });
    expect(createHold).not.toHaveBeenCalled();
  });

  it.each(["", "   "])("treats the email %j as absent (#14087)", async (guestEmail) => {
    const store = makeInMemoryStore([makeAlert({ guestEmail })]);
    const service = buildService(store, { smsConfigured: false });

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res).toEqual({ matched: false });
    expect(createHold).not.toHaveBeenCalled();
  });

  it("skips an alert with no contact at all even when SMS is configured (#14087)", async () => {
    const store = makeInMemoryStore([makeAlert({ guestEmail: null, guestPhone: null })]);
    const service = buildService(store);

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res).toEqual({ matched: false });
    expect(createHold).not.toHaveBeenCalled();
  });

  it("still offers a phone-only alert when SMS is configured (#14087)", async () => {
    const store = makeInMemoryStore([makeAlert({ guestEmail: null })]);
    const service = buildService(store);

    const res = await service.backfillCancelledReservation(freedSlot);

    expect(res.matched).toBe(true);
    expect(sendSms).toHaveBeenCalledWith(expect.objectContaining({ to: "+15551234567" }));
  });

  it("skips unreachable candidates in the expiry cascade (#14087)", async () => {
    const first = makeAlert({ id: "alert-1", createdAt: new Date("2026-07-10T09:00:00Z") });
    const phoneOnly = makeAlert({
      id: "alert-2",
      guestEmail: null,
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, phoneOnly]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef, smsConfigured: false });
    const initial = await service.backfillCancelledReservation(freedSlot);
    expect(initial.matched).toBe(true);
    createHold.mockClear();

    nowRef.value = new Date(fixedNow.getTime() + 16 * 60 * 1000);
    const outcome = await service.handleAlertExpiry("venue-1", "alert-1");

    expect(outcome).toEqual({ expired: true, cascaded: false });
    expect(createHold).not.toHaveBeenCalled();
    expect(store.rows.get("alert-2")?.status).toBe("WAITING");
  });

  it("releases the hold and avoids double-notification when concurrent cancellations race on CAS", async () => {
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, second]);
    const realMarkNotified = store.markNotified.bind(store);
    // Simulate a concurrent winner beating this invocation on alert-1's CAS write.
    store.markNotified = vi.fn(async (id, data) => {
      if (id === "alert-1") return null;
      return realMarkNotified(id, data);
    });
    const service = buildService(store);

    const res = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });

    expect(res.matched).toBe(true);
    if (!res.matched) return;
    expect(res.alert.id).toBe("alert-2");
    expect(releaseHold).toHaveBeenCalledWith("hold-1", expect.any(String));
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "second@example.com" }));
  });

  it("still delivers SMS and marks NOTIFIED if email dispatch throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sendEmail.mockRejectedValueOnce(new Error("Resend outage"));
    const store = makeInMemoryStore([makeAlert()]);
    const service = buildService(store);

    const res = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });

    expect(res.matched).toBe(true);
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("slot-alert backfill email dispatch failed")
    );
    warn.mockRestore();
  });

  it("validates a live claim token and returns expired/already_claimed/not_found accurately", async () => {
    const store = makeInMemoryStore([makeAlert()]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const backfill = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(backfill.matched).toBe(true);
    if (!backfill.matched) return;
    const token = backfill.alert.claimToken!;

    expect(await service.claimByToken("venue-other", token)).toEqual({
      ok: false,
      reason: "not_found",
    });

    const valid = await service.claimByToken("venue-1", token);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.hold.id).toBe(backfill.hold.id);
      expect(valid.alert.id).toBe(backfill.alert.id);
    }
    expect(watchHold).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: backfill.hold.id })
    );

    await service.markClaimedByHoldId("venue-1", backfill.hold.id);
    expect(await service.claimByToken("venue-1", token)).toEqual({
      ok: false,
      reason: "already_claimed",
    });
  });

  it("cascades cleanly via handleAlertExpiry even if holdService.cleanupExpired already deleted the hold", async () => {
    const first = makeAlert({
      id: "alert-1",
      guestName: "First Diner",
      guestEmail: "first@example.com",
      guestPhone: null,
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestName: "Second Diner",
      guestEmail: "second@example.com",
      guestPhone: "+15559990000",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, second]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    // Simulate opportunistic cleanupExpired() deleting the hold row BEFORE the expiry job fires.
    holds.delete(initial.hold.id);

    const afterExpiry = new Date(fixedNow.getTime() + 16 * 60 * 1000);
    nowRef.value = afterExpiry;
    sendEmail.mockClear();
    sendSms.mockClear();

    const observedVenueIds: Array<string | null> = [];
    const origFindExpired = store.findExpiredNotified.bind(store);
    store.findExpiredNotified = async (venueId, now) => {
      observedVenueIds.push(getCurrentVenueId());
      return origFindExpired(venueId, now);
    };

    const cascade = await expireAndCascadeSlotAlerts({
      venueId: "venue-1",
      now: afterExpiry,
      service,
    });

    expect(observedVenueIds).toEqual(["venue-1"]);
    expect(cascade).toEqual({ expiredCount: 1, cascadedCount: 1 });
    expect(store.rows.get("alert-1")?.status).toBe("EXPIRED");
    expect(store.rows.get("alert-2")?.status).toBe("NOTIFIED");
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "second@example.com" }));
    expect(sendSms).toHaveBeenCalledWith(expect.objectContaining({ to: "+15559990000" }));
  });

  it("triggers expiry cascade when a guest submits an expired claim token via claimByToken", async () => {
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, second]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    const afterExpiry = new Date(fixedNow.getTime() + 16 * 60 * 1000);
    nowRef.value = afterExpiry;
    sendEmail.mockClear();

    const claimOutcome = await service.claimByToken("venue-1", initial.alert.claimToken!);
    expect(claimOutcome).toEqual({ ok: false, reason: "expired" });
    expect(store.rows.get("alert-1")?.status).toBe("EXPIRED");
    expect(store.rows.get("alert-2")?.status).toBe("NOTIFIED");
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "second@example.com" }));
  });

  it("preserves a payment-extended hold and reschedules expiry instead of cascading", async () => {
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, second]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    const extendedExpiresAt = new Date(fixedNow.getTime() + 22 * 60 * 1000);
    holds.set(initial.hold.id, { ...initial.hold, expiresAt: extendedExpiresAt.toISOString() });

    nowRef.value = new Date(fixedNow.getTime() + 16 * 60 * 1000);
    scheduleExpiry.mockClear();
    releaseHold.mockClear();

    const outcome = await service.handleAlertExpiry("venue-1", initial.alert.id);

    expect(outcome).toEqual({ expired: false, cascaded: false });
    expect(store.rows.get("alert-1")?.status).toBe("NOTIFIED");
    expect(store.rows.get("alert-2")?.status).toBe("WAITING");
    expect(holds.has(initial.hold.id)).toBe(true);
    expect(releaseHold).not.toHaveBeenCalled();
    expect(scheduleExpiry).toHaveBeenCalledWith({
      alertId: "alert-1",
      venueId: "venue-1",
      claimToken: expect.any(String),
      delayMs: 6 * 60 * 1000,
      rescheduledAt: nowRef.value,
    });
  });

  it("reschedules a still-live hold under a job id the queue has not seen (#14113)", async () => {
    const store = makeInMemoryStore([makeAlert({ id: "alert-1" })]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });
    // Both schedulers ignore an id that is already held, including the running job's.
    const heldIds = new Set<string>();
    let accepted = 0;
    scheduleExpiry.mockImplementation(async (request: SlotAlertExpiryRequest) => {
      const jobId = slotAlertExpiryJobId(
        request.alertId,
        request.claimToken,
        request.rescheduledAt
      );
      if (!heldIds.has(jobId)) accepted += 1;
      heldIds.add(jobId);
    });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    const extendedExpiresAt = new Date(fixedNow.getTime() + 22 * 60 * 1000).toISOString();
    holds.set(initial.hold.id, { ...initial.hold, expiresAt: extendedExpiresAt });

    // Two runs against one hold expiry: the second models a rescheduled job that fired early.
    for (const minutes of [16, 21]) {
      nowRef.value = new Date(fixedNow.getTime() + minutes * 60 * 1000);
      await service.handleAlertExpiry("venue-1", initial.alert.id);
    }

    expect(accepted).toBe(3);
  });

  it("returns early for a NOTIFIED alert with a future expiresAt and releases no hold", async () => {
    const store = makeInMemoryStore([makeAlert({ id: "alert-1" })]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    // A lapsed hold leaves the alert's own expiresAt as the only thing protecting the offer.
    holds.set(initial.hold.id, { ...initial.hold, expiresAt: fixedNow.toISOString() });
    nowRef.value = new Date(fixedNow.getTime() + 60 * 1000);
    releaseHold.mockClear();

    const outcome = await service.handleAlertExpiry("venue-1", initial.alert.id);

    expect(outcome).toEqual({ expired: false, cascaded: false });
    expect(store.rows.get("alert-1")?.status).toBe("NOTIFIED");
    expect(holds.has(initial.hold.id)).toBe(true);
    expect(releaseHold).not.toHaveBeenCalled();
  });

  it("allows claimByToken to succeed while a payment-extended hold is still live", async () => {
    const store = makeInMemoryStore([makeAlert({ id: "alert-1" })]);
    const nowRef = { value: fixedNow };
    const service = buildService(store, { nowRef });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    const extendedExpiresAt = new Date(fixedNow.getTime() + 22 * 60 * 1000).toISOString();
    holds.set(initial.hold.id, { ...initial.hold, expiresAt: extendedExpiresAt });

    nowRef.value = new Date(fixedNow.getTime() + 16 * 60 * 1000);

    const claimOutcome = await service.claimByToken("venue-1", initial.alert.claimToken!);

    expect(claimOutcome.ok).toBe(true);
    if (claimOutcome.ok) {
      expect(claimOutcome.hold.expiresAt).toBe(extendedExpiresAt);
    }
    expect(store.rows.get("alert-1")?.status).toBe("CLAIMED");
  });

  it("voids any hold deposit before releasing an expired slot-alert hold", async () => {
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const store = makeInMemoryStore([first, second]);
    const nowRef = { value: fixedNow };
    const voidHoldDeposit = vi.fn().mockResolvedValue(true);
    const service = buildService(store, { nowRef, voidHoldDeposit });

    const initial = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(initial.matched).toBe(true);
    if (!initial.matched) return;

    nowRef.value = new Date(fixedNow.getTime() + 16 * 60 * 1000);
    releaseHold.mockClear();

    const outcome = await service.handleAlertExpiry("venue-1", initial.alert.id);

    expect(outcome).toEqual({ expired: true, cascaded: true });
    expect(voidHoldDeposit).toHaveBeenCalledWith(initial.hold.id, "venue-1");
    expect(releaseHold).toHaveBeenCalledWith(initial.hold.id, initial.hold.sessionId);
    expect(voidHoldDeposit.mock.invocationCallOrder[0]).toBeLessThan(
      releaseHold.mock.invocationCallOrder[0]!
    );
  });

  it("keeps the expired hold row if voiding its deposit fails or throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });

    for (const stub of [
      () => vi.fn().mockResolvedValue(false),
      () => vi.fn().mockRejectedValue(new Error("Stripe unavailable")),
    ]) {
      holds.clear();
      const store = makeInMemoryStore([first, second]);
      const nowRef = { value: fixedNow };
      const voidHoldDeposit = stub();
      const service = buildService(store, { nowRef, voidHoldDeposit });

      const initial = await service.backfillCancelledReservation({
        venueId: "venue-1",
        date: "2026-07-18",
        startTime: "2026-07-18T19:00:00.000Z",
        tableId: "table-7",
        partySize: 4,
      });
      expect(initial.matched).toBe(true);
      if (!initial.matched) return;

      nowRef.value = new Date(fixedNow.getTime() + 16 * 60 * 1000);
      releaseHold.mockClear();

      const outcome = await service.handleAlertExpiry("venue-1", initial.alert.id);

      expect(outcome).toEqual({ expired: true, cascaded: true });
      expect(voidHoldDeposit).toHaveBeenCalledWith(initial.hold.id, "venue-1");
      expect(releaseHold).not.toHaveBeenCalled();
      expect(holds.has(initial.hold.id)).toBe(true);
      expect(store.rows.get("alert-1")?.status).toBe("EXPIRED");
    }
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("could not release deposit of expired slot-alert hold")
    );
    warn.mockRestore();
  });

  it("releases the created hold when store.markNotified throws", async () => {
    const store = makeInMemoryStore([makeAlert({ id: "alert-1" })]);
    store.markNotified = vi.fn().mockRejectedValueOnce(new Error("db write failed"));
    const service = buildService(store);

    await expect(
      service.backfillCancelledReservation({
        venueId: "venue-1",
        date: "2026-07-18",
        startTime: "2026-07-18T19:00:00.000Z",
        tableId: "table-7",
        partySize: 4,
      })
    ).rejects.toThrow("db write failed");

    expect(releaseHold).toHaveBeenCalledWith("hold-1", expect.any(String));
    expect(holds.size).toBe(0);
  });

  it("persists notificationConsentAt and manageTokenHash, and omits manageToken on duplicate 200 (#13626)", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store);
    const consentIso = "2026-07-15T14:55:00.000Z";

    const created = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      notificationConsentAt: consentIso,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.manageToken).toBeTruthy();
    expect(created.alert.notificationConsentAt?.toISOString()).toBe(consentIso);
    expect(created.alert.manageTokenHash).toMatch(/^[0-9a-f]{64}$/);

    const status = await service.getStatusByManageToken(
      "venue-1",
      created.alert.id,
      created.manageToken!
    );
    expect(status?.id).toBe(created.alert.id);
    expect(
      await service.getStatusByManageToken("venue-1", created.alert.id, "wrong-token")
    ).toBeNull();

    const dup = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      notificationConsentAt: consentIso,
    });
    expect(dup.ok && dup.deduplicated).toBe(true);
    if (dup.ok) expect(dup.manageToken).toBeUndefined();
  });

  it("offers a 12:30 AM table of the same service to an alert running to the end of the day, naming the day the guest arrives (#14638)", async () => {
    const alert = makeAlert({
      id: "alert-late",
      date: "2026-07-17",
      windowStartMin: 18 * 60,
      windowEndMin: 1440,
    });
    const store = makeInMemoryStore([alert]);
    const service = buildService(store);
    // Friday service 2026-07-17; the freed table is Saturday 00:30 UTC, after midnight.
    const res = await service.backfillCancelledReservation(
      {
        venueId: "venue-1",
        date: "2026-07-17",
        startTime: "2026-07-18T00:30:00.000Z",
        tableId: "table-7",
        partySize: 4,
      },
      new Date("2026-07-18T00:10:00.000Z")
    );
    expect(res.matched).toBe(true);
    expect(sendSms).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("on Saturday, July 18, 2026 at 12:30 AM"),
      })
    );
  });

  it("keeps an alert for the previous service date claimable after midnight (#14638)", async () => {
    const alert = makeAlert({
      id: "alert-keep",
      date: "2026-07-17",
      windowStartMin: 18 * 60,
      windowEndMin: 1440,
    });
    const store = makeInMemoryStore([alert]);
    const service = buildService(store);
    await service.expireAndCascade("venue-1", new Date("2026-07-18T00:10:00.000Z"));
    expect(store.rows.get("alert-keep")?.status).toBe("WAITING");
    await service.expireAndCascade("venue-1", new Date("2026-07-19T00:10:00.000Z"));
    expect(store.rows.get("alert-keep")?.status).toBe("EXPIRED");
  });

  it("expires stale WAITING alerts for past service dates and never offers them (#13626)", async () => {
    const stale = makeAlert({ id: "alert-stale", date: "2026-07-13" });
    const future = makeAlert({ id: "alert-future", date: "2026-07-18" });
    const store = makeInMemoryStore([stale, future]);
    const service = buildService(store);

    const res = await service.backfillSlot({
      venueId: "venue-1",
      date: "2026-07-13",
      startTime: "2026-07-13T19:00:00.000Z",
      tableId: "table-7",
      capacity: 4,
    });
    expect(res.matched).toBe(false);

    // Even when a future slot opens, the past-date WAITING row is swept to EXPIRED.
    await service.expireAndCascade("venue-1", fixedNow);
    expect(store.rows.get("alert-stale")?.status).toBe("EXPIRED");
    expect(store.rows.get("alert-future")?.status).toBe("WAITING");
  });

  it("allows exactly one winner on concurrent claimByToken calls and suppresses sibling WAITING alerts (#13626)", async () => {
    const first = makeAlert({
      id: "alert-1",
      date: "2026-07-18",
      guestEmail: "guest@example.com",
      guestPhone: "+15551112222",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const siblingSameEmail = makeAlert({
      id: "alert-2",
      date: "2026-07-18",
      windowStartMin: 19 * 60,
      windowEndMin: 21 * 60,
      guestEmail: "GUEST@EXAMPLE.COM",
      guestPhone: null,
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const otherDate = makeAlert({
      id: "alert-3",
      date: "2026-07-19",
      guestEmail: "guest@example.com",
      createdAt: new Date("2026-07-10T11:00:00Z"),
    });
    const store = makeInMemoryStore([first, siblingSameEmail, otherDate]);
    const service = buildService(store);

    const backfill = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(backfill.matched).toBe(true);
    if (!backfill.matched) return;

    const [a, b] = await Promise.all([
      service.claimByToken("venue-1", backfill.alert.claimToken!),
      service.claimByToken("venue-1", backfill.alert.claimToken!),
    ]);
    const winners = [a, b].filter((r) => r.ok);
    const losers = [a, b].filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toEqual([{ ok: false, reason: "already_claimed" }]);

    // Same (venueId, date, normalized email) WAITING alert is suppressed; other date stays WAITING.
    expect(store.rows.get("alert-2")?.status).toBe("CANCELLED");
    expect(store.rows.get("alert-3")?.status).toBe("WAITING");
  });

  it("rejects claimByToken with unavailable when availability revalidation fails (#13626)", async () => {
    const store = makeInMemoryStore([makeAlert()]);
    const revalidateAvailability = vi.fn().mockResolvedValue(false);
    const service = buildService(store, { revalidateAvailability });

    const backfill = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(backfill.matched).toBe(true);
    if (!backfill.matched) return;

    const outcome = await service.claimByToken("venue-1", backfill.alert.claimToken!);
    expect(outcome).toEqual({ ok: false, reason: "unavailable" });
    expect(revalidateAvailability).toHaveBeenCalledTimes(1);
    expect(store.rows.get("alert-1")?.status).toBe("NOTIFIED");
  });

  it("declining an offered alert releases its hold, records declinedAt, and cascades to the next WAITING guest (#13626)", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store);

    const first = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      guestName: "First",
      guestEmail: "first@example.com",
      notificationConsentAt: fixedNow.toISOString(),
    });
    const second = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      guestName: "Second",
      guestEmail: "second@example.com",
      notificationConsentAt: fixedNow.toISOString(),
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    const backfill = await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });
    expect(backfill.matched).toBe(true);
    if (!backfill.matched) return;

    sendEmail.mockClear();
    const declined = await service.declineByManageToken(
      "venue-1",
      first.alert.id,
      first.manageToken!,
      fixedNow
    );
    expect(declined.ok).toBe(true);
    if (!declined.ok) return;
    expect(declined.cascaded).toBe(true);
    expect(declined.alert.status).toBe("CANCELLED");
    expect(declined.alert.declinedAt?.toISOString()).toBe(fixedNow.toISOString());
    expect(store.rows.get(second.alert.id)?.status).toBe("NOTIFIED");
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "second@example.com" }));
  });

  it("cancelling a notified alert releases its hold and cascades cleanly (#13626)", async () => {
    const store = makeInMemoryStore();
    const service = buildService(store);

    const first = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      guestName: "First",
      guestEmail: "first@example.com",
      notificationConsentAt: fixedNow.toISOString(),
    });
    const second = await service.createAlert("venue-1", {
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      guestName: "Second",
      guestEmail: "second@example.com",
      notificationConsentAt: fixedNow.toISOString(),
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    await service.backfillCancelledReservation({
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    });

    const cancelled = await service.cancelByManageToken(
      "venue-1",
      first.alert.id,
      first.manageToken!,
      fixedNow
    );
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.cascaded).toBe(true);
    expect(cancelled.alert.status).toBe("CANCELLED");
    expect(store.rows.get(second.alert.id)?.status).toBe("NOTIFIED");
  });

  describe("undoing an offer no channel delivered (#14088)", () => {
    const first = makeAlert({
      id: "alert-1",
      guestEmail: "first@example.com",
      guestPhone: "+15550001111",
      createdAt: new Date("2026-07-10T09:00:00Z"),
    });
    const second = makeAlert({
      id: "alert-2",
      guestEmail: "second@example.com",
      guestPhone: "+15550002222",
      createdAt: new Date("2026-07-10T10:00:00Z"),
    });
    const cancelledReservation = {
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      tableId: "table-7",
      partySize: 4,
    };

    function failSendsTo(...contacts: string[]) {
      const send = async ({ to }: { to: string }) => {
        if (contacts.includes(to)) throw new Error("provider outage");
      };
      sendEmail.mockImplementation(send);
      sendSms.mockImplementation(send);
    }

    const failFirst = () => failSendsTo("first@example.com", "+15550001111");

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
      sendEmail.mockReset().mockResolvedValue(undefined);
      sendSms.mockReset().mockResolvedValue(undefined);
      vi.restoreAllMocks();
    });

    it("releases the hold and returns the alert to WAITING when every send fails", async () => {
      failFirst();
      const store = makeInMemoryStore([first]);
      const service = buildService(store);

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res).toEqual({ matched: false });
      expect(holds.size).toBe(0);
      expect(store.rows.get("alert-1")).toMatchObject({
        status: "WAITING",
        claimToken: null,
        holdId: null,
        offeredStartTime: null,
        offeredTableId: null,
        notifiedAt: null,
        expiresAt: null,
      });
    });

    it("tries the next candidate after undoing the offer", async () => {
      failFirst();
      const store = makeInMemoryStore([first, second]);
      const service = buildService(store);

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res.matched && res.alert.id).toBe("alert-2");
      expect(store.rows.get("alert-1")?.status).toBe("WAITING");
      expect([...holds.keys()]).toEqual(["hold-2"]);
      expect(scheduleExpiry).toHaveBeenLastCalledWith(
        expect.objectContaining({ alertId: "alert-2" })
      );
    });

    it("keeps the offer when email fails and SMS succeeds", async () => {
      failSendsTo("first@example.com");
      const store = makeInMemoryStore([first, second]);
      const service = buildService(store);

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res.matched && res.alert.id).toBe("alert-1");
      expect(store.rows.get("alert-1")?.status).toBe("NOTIFIED");
      expect([...holds.keys()]).toEqual(["hold-1"]);
      expect(releaseHold).not.toHaveBeenCalled();
    });

    it("undoes the offer when email fails and SMS is unconfigured", async () => {
      failSendsTo("first@example.com");
      const store = makeInMemoryStore([first]);
      const service = buildService(store, { smsConfigured: false });

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res).toEqual({ matched: false });
      expect(store.rows.get("alert-1")?.status).toBe("WAITING");
      expect(holds.size).toBe(0);
    });

    it("ends the loop with no hold left when every candidate's send fails", async () => {
      failSendsTo("first@example.com", "+15550001111", "second@example.com", "+15550002222");
      const store = makeInMemoryStore([first, second]);
      const service = buildService(store);

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res).toEqual({ matched: false });
      expect(sendEmail).toHaveBeenCalledTimes(2);
      expect(holds.size).toBe(0);
      expect([...store.rows.values()].map((r) => r.status)).toEqual(["WAITING", "WAITING"]);
    });

    it("ignores an expiry job that fires for a reverted alert", async () => {
      failFirst();
      const store = makeInMemoryStore([first]);
      const service = buildService(store);
      await service.backfillCancelledReservation(cancelledReservation);
      releaseHold.mockClear();

      const outcome = await service.handleAlertExpiry(
        "venue-1",
        "alert-1",
        new Date(fixedNow.getTime() + 16 * 60 * 1000)
      );

      expect(outcome).toEqual({ expired: false, cascaded: false });
      expect(store.rows.get("alert-1")?.status).toBe("WAITING");
      expect(releaseHold).not.toHaveBeenCalled();
    });

    it("voids the hold deposit before deleting the hold", async () => {
      failFirst();
      const voidHoldDeposit = vi.fn().mockResolvedValue(true);
      const service = buildService(makeInMemoryStore([first]), { voidHoldDeposit });

      await service.backfillCancelledReservation(cancelledReservation);

      expect(voidHoldDeposit).toHaveBeenCalledWith("hold-1", "venue-1");
      expect(releaseHold).toHaveBeenCalledWith("hold-1", expect.any(String));
      expect(voidHoldDeposit.mock.invocationCallOrder[0]).toBeLessThan(
        releaseHold.mock.invocationCallOrder[0]!
      );
    });

    it("keeps the hold row if its deposit cannot be voided, and still moves on", async () => {
      failFirst();
      const voidHoldDeposit = vi.fn().mockRejectedValue(new Error("Stripe unavailable"));
      const store = makeInMemoryStore([first, second]);
      const service = buildService(store, { voidHoldDeposit });

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res.matched && res.alert.id).toBe("alert-2");
      expect(store.rows.get("alert-1")?.status).toBe("WAITING");
      expect(holds.has("hold-1")).toBe(true);
      expect(releaseHold).not.toHaveBeenCalled();
    });

    it("leaves the hold alone when the alert changed while the sends were failing", async () => {
      const store = makeInMemoryStore([first, second]);
      const service = buildService(store);
      // The guest cancels mid-send; that path owns the hold and the cascade.
      sendEmail.mockImplementation(async () => {
        await store.markCancelled!("alert-1", { expectedStatuses: ["NOTIFIED"] });
        throw new Error("provider outage");
      });
      sendSms.mockRejectedValue(new Error("provider outage"));

      await service.backfillCancelledReservation(cancelledReservation);

      expect(store.rows.get("alert-1")?.status).toBe("CANCELLED");
      expect(store.rows.get("alert-2")?.status).toBe("WAITING");
      expect(releaseHold).not.toHaveBeenCalled();
    });

    it("keeps the offer and schedules its expiry when the revert write fails", async () => {
      failFirst();
      const store = makeInMemoryStore([first, second]);
      store.revertNotified = vi.fn().mockRejectedValue(new Error("db write failed"));
      const service = buildService(store);

      const res = await service.backfillCancelledReservation(cancelledReservation);

      expect(res.matched && res.alert.id).toBe("alert-1");
      expect(releaseHold).not.toHaveBeenCalled();
      expect(scheduleExpiry).toHaveBeenCalledWith(expect.objectContaining({ alertId: "alert-1" }));
    });
  });

  describe("expiry scheduling and slow sends (#14108)", () => {
    const freed = {
      venueId: "venue-1",
      date: "2026-07-18",
      startTime: "2026-07-18T19:00:00.000Z",
      capacity: 4,
    };
    const guest = (id: string, createdAt: string) =>
      makeAlert({
        id,
        guestEmail: `${id}@example.com`,
        guestPhone: null,
        createdAt: new Date(createdAt),
      });

    afterEach(() => {
      sendEmail.mockReset().mockResolvedValue(undefined);
      scheduleExpiry.mockReset().mockResolvedValue(undefined);
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("schedules the expiry job, keyed by the offer's claimToken, before any send", async () => {
      const store = makeInMemoryStore([guest("alert-1", "2026-07-10T09:00:00Z")]);

      const res = await buildService(store).backfillSlot(freed);

      expect(scheduleExpiry).toHaveBeenCalledWith(
        expect.objectContaining({ claimToken: res.matched && res.alert.claimToken })
      );
      expect(scheduleExpiry.mock.invocationCallOrder[0]).toBeLessThan(
        sendEmail.mock.invocationCallOrder[0]!
      );
    });

    it("measures the delay from the time of scheduling, not from before earlier sends", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const nowRef = { value: fixedNow };
      sendEmail.mockImplementationOnce(async () => {
        nowRef.value = new Date(fixedNow.getTime() + 5 * 60 * 1000);
        throw new Error("provider timeout");
      });
      const store = makeInMemoryStore([
        guest("alert-1", "2026-07-10T09:00:00Z"),
        guest("alert-2", "2026-07-10T10:00:00Z"),
      ]);

      await buildService(store, { nowRef }).backfillSlot(freed);

      expect(scheduleExpiry).toHaveBeenLastCalledWith(
        expect.objectContaining({ alertId: "alert-2", delayMs: 10 * 60 * 1000 })
      );
    });

    it("still sends the offer when the job queue never answers", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.useFakeTimers();
      scheduleExpiry.mockImplementation(() => new Promise<void>(() => {}));
      const store = makeInMemoryStore([guest("alert-1", "2026-07-10T09:00:00Z")]);

      const pending = buildService(store).backfillSlot(freed);
      await vi.advanceTimersByTimeAsync(5_000);

      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect((await pending).matched).toBe(true);
    });
  });
});

describe("slotAlertExpiryJobId (#14108)", () => {
  it("is distinct per offer of the same alert", () => {
    expect(slotAlertExpiryJobId("alert-1", "token-a")).not.toBe(
      slotAlertExpiryJobId("alert-1", "token-b")
    );
  });

  it("is stable per offer, has no colon, and never contains the raw claim token", () => {
    const jobId = slotAlertExpiryJobId("alert-1", "secret-claim-token");

    expect(jobId).toBe(slotAlertExpiryJobId("alert-1", "secret-claim-token"));
    expect(jobId).toMatch(/^slot-alert-expiry_alert-1_[0-9a-f]{16}$/);
  });

  it("appends the reschedule instant and still hides the raw claim token (#14113)", () => {
    const jobId = slotAlertExpiryJobId("alert-1", "secret-claim-token", new Date(1_000));

    expect(jobId).toMatch(/^slot-alert-expiry_alert-1_[0-9a-f]{16}_1000$/);
  });
});

describe("createDefaultSlotAlertService without a configured email provider (#14108)", () => {
  const freed = {
    venueId: "venue-1",
    date: "2026-07-18",
    startTime: "2026-07-18T19:00:00.000Z",
    capacity: 4,
  };
  const at = new Date("2026-07-15T15:00:00.000Z");

  function arrange() {
    const alert = makeAlert({ guestPhone: null });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: "venue-1",
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "UTC",
    } as never);
    slotAlertTable.findMany.mockResolvedValue([alert]);
    slotAlertTable.update.mockImplementation(async ({ data }) => ({ ...alert, ...data }));
    slotAlertTable.updateMany.mockResolvedValue({ count: 0 });
    return vi.spyOn(holdService, "create").mockResolvedValue({
      success: true,
      hold: { id: "hold-1", tableId: "table-7", expiresAt: "2026-07-15T15:15:00.000Z" },
    } as never);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("takes no hold for an email-only alert, and never calls the no-op sender", async () => {
    const createHold = arrange();
    const sendClosureEmail = vi.fn().mockResolvedValue(undefined);
    const service = createDefaultSlotAlertService({
      dispatcher: {
        emailEnabled: false,
        smsEnabled: false,
        sendClosureEmail,
        sendClosureSms: vi.fn(),
      },
    });

    const res = await service.backfillSlot(freed, at);

    expect(res).toEqual({ matched: false });
    expect(createHold).not.toHaveBeenCalled();
    expect(sendClosureEmail).not.toHaveBeenCalled();
  });

  it.each([
    { maxCovers: 5, matched: true },
    { maxCovers: null, matched: false },
  ])(
    "matches a freed 4-top with maxCovers $maxCovers to a party of 5: $matched (#14485)",
    async ({ maxCovers, matched }) => {
      arrange();
      slotAlertTable.findMany.mockResolvedValue([makeAlert({ guestPhone: null, partySize: 5 })]);
      vi.mocked(prisma.table.findUnique).mockResolvedValue({ capacity: 4, maxCovers } as never);
      const service = createDefaultSlotAlertService({
        dispatcher: {
          emailEnabled: true,
          smsEnabled: false,
          sendClosureEmail: vi.fn().mockResolvedValue(undefined),
          sendClosureSms: vi.fn(),
        },
      });

      const res = await service.backfillCancelledReservation(
        { ...freed, tableId: "table-7", partySize: 2 },
        at
      );

      expect(res.matched).toBe(matched);
    }
  );

  it("offers by email when the provider is configured", async () => {
    arrange();
    const sendClosureEmail = vi.fn().mockResolvedValue(undefined);
    const service = createDefaultSlotAlertService({
      dispatcher: {
        emailEnabled: true,
        smsEnabled: false,
        sendClosureEmail,
        sendClosureSms: vi.fn(),
      },
    });

    const res = await service.backfillSlot(freed, at);

    expect(res.matched).toBe(true);
    expect(sendClosureEmail).toHaveBeenCalledTimes(1);
  });
});

describe("createDefaultSlotAlertService undelivered offer (#14088)", () => {
  it("reverts only its own NOTIFIED offer, clearing every offer column", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const alert = makeAlert();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: "venue-1",
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "UTC",
    } as never);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValue(null);
    slotAlertTable.findMany.mockResolvedValue([alert]);
    slotAlertTable.update.mockImplementation(async ({ data }) => ({ ...alert, ...data }));
    slotAlertTable.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(holdService, "create").mockResolvedValue({
      success: true,
      hold: { id: "hold-1", tableId: "table-7", expiresAt: "2026-07-15T15:15:00.000Z" },
    } as never);

    const res = await createDefaultSlotAlertService({
      dispatcher: {
        emailEnabled: true,
        smsEnabled: false,
        sendClosureEmail: vi.fn().mockRejectedValue(new Error("provider outage")),
        sendClosureSms: vi.fn(),
      },
    }).backfillSlot(
      {
        venueId: "venue-1",
        date: "2026-07-18",
        startTime: "2026-07-18T19:00:00.000Z",
        capacity: 4,
      },
      new Date("2026-07-15T15:00:00.000Z")
    );

    expect(res).toEqual({ matched: false });
    const claimToken = slotAlertTable.update.mock.calls[0]?.[0].data.claimToken;
    expect(claimToken).toEqual(expect.any(String));
    expect(slotAlertTable.updateMany).toHaveBeenCalledWith({
      where: { id: "alert-1", status: "NOTIFIED", claimToken },
      data: {
        status: "WAITING",
        claimToken: null,
        holdId: null,
        offeredStartTime: null,
        offeredTableId: null,
        notifiedAt: null,
        expiresAt: null,
      },
    });
    vi.restoreAllMocks();
  });
});

describe("createDefaultSlotAlertService reads the day's open times (#14894)", () => {
  it.each([
    ["on its own", { tables: [{ id: "table-7" }] }],
    ["joined to another", { combination: { tableIds: ["table-6", "table-7"] } }],
  ])("offers a time the freed table can take %s", async (_case, seat) => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: "venue-1",
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "UTC",
    } as never);
    vi.mocked(prisma.table.findUnique).mockResolvedValue({ capacity: 4, maxCovers: 4 } as never);
    const alert = makeAlert({ windowStartMin: 19 * 60, windowEndMin: 21 * 60 });
    slotAlertTable.findMany.mockResolvedValue([alert]);
    slotAlertTable.update.mockImplementation(async ({ data }) => ({ ...alert, ...data }));
    vi.spyOn(availabilityService, "getDayAvailability").mockResolvedValue({
      slots: [
        { time: "2026-07-18T19:00:00.000Z", available: false, ...seat },
        { time: "2026-07-18T19:30:00.000Z", available: true, ...seat },
      ],
    } as never);
    const create = vi.spyOn(holdService, "create").mockResolvedValue({
      success: true,
      hold: { id: "hold-1", tableId: "table-7", expiresAt: "2026-07-15T15:15:00.000Z" },
    } as never);

    const res = await createDefaultSlotAlertService({
      dispatcher: {
        emailEnabled: true,
        smsEnabled: false,
        sendClosureEmail: vi.fn().mockResolvedValue(undefined),
        sendClosureSms: vi.fn(),
      },
    }).backfillCancelledReservation(
      {
        venueId: "venue-1",
        date: "2026-07-18",
        startTime: "2026-07-18T18:45:00.000Z",
        endTime: "2026-07-18T20:15:00.000Z",
        tableId: "table-7",
        partySize: 4,
      },
      new Date("2026-07-15T15:00:00.000Z")
    );

    expect(res.matched).toBe(true);
    expect(create.mock.calls[0]![0]).toMatchObject({ time: "2026-07-18T19:30:00.000Z" });
    vi.restoreAllMocks();
  });
});
