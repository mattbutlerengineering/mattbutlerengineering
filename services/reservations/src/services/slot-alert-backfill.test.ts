import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReservationHold } from "@mbe/types";
import { getCurrentVenueId } from "./venue-context-store.js";
import {
  createSlotAlertService,
  expireAndCascadeSlotAlerts,
  findMatchingSlotAlerts,
  formatMinutesLabel,
  matchesSlotAlert,
  SLOT_ALERT_HOLD_DURATION_MINUTES,
  type PeekedHoldSlot,
  type SlotAlertRecord,
  type SlotAlertStore,
} from "./slot-alert-backfill.js";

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
        status: "WAITING",
        claimToken: null,
        holdId: null,
        offeredStartTime: null,
        offeredTableId: null,
        notifiedAt: null,
        expiresAt: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(rec.id, rec);
      return { ...rec };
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
    async markClaimedByHoldId(venueId, holdId) {
      let count = 0;
      for (const [id, row] of rows.entries()) {
        if (row.venueId === venueId && row.holdId === holdId && row.status === "NOTIFIED") {
          rows.set(id, { ...row, status: "CLAIMED" });
          count += 1;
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

describe("matchesSlotAlert & findMatchingSlotAlerts", () => {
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

  it("returns matches ordered FIFO by createdAt ascending", () => {
    const later = makeAlert({ id: "a2", createdAt: new Date("2026-07-10T12:00:00Z") });
    const earlier = makeAlert({ id: "a1", createdAt: new Date("2026-07-10T09:00:00Z") });
    const tooLarge = makeAlert({ id: "a3", partySize: 6 });

    const matches = findMatchingSlotAlerts([later, tooLarge, earlier], {
      date: "2026-07-18",
      slotMin: 1140,
      capacity: 4,
    });
    expect(matches.map((m) => m.id)).toEqual(["a1", "a2"]);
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

  function buildService(
    store: SlotAlertStore,
    options: {
      nowRef?: { value: Date };
      ianaTimezone?: string;
      voidHoldDeposit?: (holdId: string, venueId: string) => Promise<boolean>;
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
      }),
      getTableCapacity: vi.fn().mockResolvedValue(4),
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
      scheduleExpiry,
      sendEmail,
      sendSms,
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
    });

    expect(res).toEqual({ ok: false, reason: "past_date" });
    expect(store.rows.size).toBe(0);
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
    });
    expect(secondByPhone.ok).toBe(true);
    if (!secondByPhone.ok) return;
    expect(secondByPhone.deduplicated).toBe(true);
    expect(secondByPhone.alert.id).toBe(first.alert.id);
    expect(store.rows.size).toBe(1);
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
        body: expect.stringContaining("7:00 PM"),
      })
    );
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
      delayMs: 6 * 60 * 1000,
    });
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
    expect(store.rows.get("alert-1")?.status).toBe("NOTIFIED");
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
});
