import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { AvailabilityConfig, VenueSettings } from "@mbe/types";
import type { BookingSnapshot, EngineTable } from "@mbe/availability";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      timeWaitlistEntry: {
        findUnique: vi.fn(),
        update: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      venue: {
        findUnique: vi.fn(),
      },
      floorPlan: { findFirst: vi.fn().mockResolvedValue(null) },
      venueService: { findMany: vi.fn().mockResolvedValue([]) },
      weeklySchedule: { findMany: vi.fn().mockResolvedValue([]) },
      weeklyScheduleService: { findMany: vi.fn().mockResolvedValue([]) },
      dateException: { findMany: vi.fn().mockResolvedValue([]) },
      availabilityBlock: { findMany: vi.fn().mockResolvedValue([]) },
      table: { findMany: vi.fn().mockResolvedValue([]) },
      reservation: { findMany: vi.fn().mockResolvedValue([]) },
      reservationHold: { findMany: vi.fn().mockResolvedValue([]) },
    },
  });
});

import { prisma } from "./database.js";
import type { CreateHoldResult } from "./hold.js";
import {
  TIME_WAITLIST_CLAIM_WINDOW_MS,
  evaluateTimeWaitlistEligibility,
  createTimeWaitlistService,
  createDefaultTimeWaitlistService,
  type TimeWaitlistEntryRecord,
  type TimeWaitlistServiceDeps,
  type TimeWaitlistStore,
} from "./time-waitlist.js";

const VENUE_ID = "venue-1";
const TIMEZONE = "UTC";
const NOW = new Date("2026-06-10T12:00:00.000Z");
const SERVICE_DATE = "2026-06-15"; // Monday
const REQUESTED_TIME = "19:00";
const REQUESTED_START = new Date("2026-06-15T19:00:00.000Z");
const REQUESTED_END = new Date("2026-06-15T20:30:00.000Z");

const TABLE_4: EngineTable = {
  id: "table-4",
  name: "Table 1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  isActive: true,
  priority: 1,
};

function baseConfig(overrides: Partial<AvailabilityConfig> = {}): AvailabilityConfig {
  return {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0, archivedAt: null }],
    weeklySchedules: [
      {
        id: "sched-1",
        name: "Regular",
        isDefault: true,
        archivedAt: null,
      },
    ],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "sched-1",
      venueServiceId: "svc-dinner",
      weekday,
      opensAt: 17 * 60, // 17:00
      lastSeatingAt: 21 * 60, // 21:00
      closesAt: 23 * 60, // 23:00
      seating: { version: 1, interval: 30 },
      bookingTypes: ["online", "phone"],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    timezone: TIMEZONE,
    config: baseConfig(),
    tables: [TABLE_4],
    reservations: [],
    holds: [],
    settings: {
      defaultReservationDuration: 90,
      maxPartySize: 8,
    },
    ...overrides,
  };
}

function makeVenueSettings(overrides: Partial<VenueSettings> = {}): VenueSettings {
  return {
    defaultReservationDuration: 90,
    maxPartySize: 8,
    minAdvanceBooking: 1, // 1 hour
    maxAdvanceBooking: 30, // 30 days
    ...overrides,
  };
}

function fullByReservation(snapshotOverrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return makeSnapshot({
    reservations: [
      {
        id: "res-existing",
        tableId: TABLE_4.id,
        startTime: REQUESTED_START,
        endTime: REQUESTED_END,
        partySize: 2,
      },
    ],
    ...snapshotOverrides,
  });
}

function fullByPacing(): BookingSnapshot {
  const table2: EngineTable = {
    id: "table-2",
    name: "Table 2",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    isActive: true,
    priority: 2,
  };
  return makeSnapshot({
    tables: [TABLE_4, table2],
    reservations: [
      {
        id: "res-pacing",
        tableId: TABLE_4.id,
        startTime: REQUESTED_START,
        endTime: REQUESTED_END,
        partySize: 4,
      },
    ],
    settings: {
      defaultReservationDuration: 90,
      maxPartySize: 8,
      pacingRules: [{ maxCoversPerSlot: 4, timeWindowMinutes: 30 }],
    },
  });
}

describe("evaluateTimeWaitlistEligibility (ADR-042 pure pipeline check)", () => {
  it("accepts join when refusal is no_table and waitlist channel is open", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: true, code: "no_table" });
  });

  it("accepts join when refusal is pacing and waitlist channel is open", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByPacing(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: true, code: "pacing" });
  });

  it("refuses join for an available time", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: makeSnapshot(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "available" });
  });

  it("refuses join when the waitlist channel is closed by an availability block", () => {
    const config = baseConfig({
      availabilityBlocks: [
        {
          id: "blk-wl-off",
          targetKind: "channel",
          channels: ["waitlist"],
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      ],
    });
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "waitlist_closed" });
  });

  it("refuses join for a party that no table at the venue could ever seat", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: makeSnapshot({ tables: [TABLE_4] }), // max capacity 4
      venueSettings: makeVenueSettings({ maxPartySize: 10 }),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 6,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "party_unseatable" });
  });

  it("refuses join for booking_off (online booking closed)", () => {
    const config = baseConfig({
      availabilityBlocks: [
        {
          id: "blk-online-off",
          targetKind: "channel",
          channels: ["online"],
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      ],
    });
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "booking_off" });
  });

  it("refuses join for too_soon (within minAdvanceBooking)", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings({ minAdvanceBooking: 24 }),
      serviceDate: "2026-06-10",
      requestedTime: "19:00",
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "too_soon" });
  });

  it("refuses join for too_far (beyond maxAdvanceBooking)", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings({ maxAdvanceBooking: 3 }),
      serviceDate: SERVICE_DATE, // 5 days out
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "too_far" });
  });

  it("uses the public window only: a date inside the member window is still too_far (claim and offer use the public window too)", () => {
    const input = {
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings({ maxAdvanceBooking: 3, memberLeadDays: 10 }),
      serviceDate: SERVICE_DATE, // 5 days out: past public 3, inside member 13
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    };
    const result = evaluateTimeWaitlistEligibility({ ...input, member: true } as typeof input);
    expect(result).toMatchObject({ eligible: false, reason: "too_far" });
  });

  it("refuses join for closed (whole-day venue closure)", () => {
    const config = baseConfig({
      dateExceptions: [
        {
          id: "exc-closed",
          kind: "closed",
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          source: "manual",
        },
      ],
    });
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "closed" });
  });

  it("refuses join for channel_not_offered (service is phone-only)", () => {
    const config = baseConfig();
    for (const wss of config.weeklyScheduleServices) {
      wss.bookingTypes = ["phone"];
    }
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "channel_not_offered" });
  });

  it("refuses join for party_size (exceeds venue maxPartySize)", () => {
    const bigTable: EngineTable = { ...TABLE_4, id: "big", capacity: 12, maxCovers: 12 };
    const result = evaluateTimeWaitlistEligibility({
      snapshot: makeSnapshot({
        tables: [bigTable],
        settings: { defaultReservationDuration: 90, maxPartySize: 4 },
      }),
      venueSettings: makeVenueSettings({ maxPartySize: 4 }),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 6,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "party_size" });
  });

  it("refuses join for outside_service (before opening or off seating grid)", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: "15:00",
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "outside_service" });
  });

  it("refuses join for after_last_seating", () => {
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: "21:30",
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "after_last_seating" });
  });

  it("refuses join for blocked (partial window venue closure)", () => {
    const config = baseConfig({
      availabilityBlocks: [
        {
          id: "blk-block-window",
          targetKind: "venue",
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 18 * 60 + 30, to: 20 * 60 },
          source: "manual",
        },
      ],
    });
    const result = evaluateTimeWaitlistEligibility({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "blocked" });
  });

  it("refuses join when all suitable tables are blocked by a table closure", () => {
    const config = baseConfig({
      availabilityBlocks: [
        {
          id: "blk-table-block",
          targetKind: "table",
          tableIds: [TABLE_4.id],
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      ],
      availabilityBlockTables: [{ blockId: "blk-table-block", tableId: TABLE_4.id }],
    });
    const result = evaluateTimeWaitlistEligibility({
      snapshot: makeSnapshot({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      partySize: 2,
      now: NOW,
    });
    expect(result).toMatchObject({ eligible: false, reason: "blocked" });
  });
});

function createInMemoryStore(): {
  store: TimeWaitlistStore;
  rows: TimeWaitlistEntryRecord[];
} {
  const rows: TimeWaitlistEntryRecord[] = [];
  let seq = 1;
  const store: TimeWaitlistStore = {
    async create(data) {
      const row: TimeWaitlistEntryRecord = {
        id: `tw-${seq++}`,
        venueId: data.venueId,
        serviceDate: data.serviceDate,
        requestedTime: data.requestedTime,
        partySize: data.partySize,
        guestName: data.guestName,
        guestPhone: data.guestPhone,
        ...(data.locale ? { locale: data.locale } : {}),
        status: "WAITING",
        claimToken: null,
        offerExpiresAt: null,
        createdAt: data.createdAt ?? new Date(NOW.getTime() + seq * 1000),
        updatedAt: data.createdAt ?? new Date(NOW.getTime() + seq * 1000),
      };
      rows.push(row);
      return { ...row };
    },
    async findById(id) {
      const found = rows.find((r) => r.id === id);
      return found ? { ...found } : null;
    },
    async findByClaimToken(claimToken) {
      const found = rows.find((r) => r.claimToken === claimToken);
      return found ? { ...found } : null;
    },
    async findWaitingForDate(venueId, serviceDate) {
      return rows
        .filter(
          (r) => r.venueId === venueId && r.serviceDate === serviceDate && r.status === "WAITING"
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => ({ ...r }));
    },
    async findAlreadyBooked() {
      return new Set();
    },
    async findActiveOfferedForSlot(venueId, serviceDate, requestedTime, now) {
      const found = rows.find(
        (r) =>
          r.venueId === venueId &&
          r.serviceDate === serviceDate &&
          r.requestedTime === requestedTime &&
          r.status === "OFFERED" &&
          r.offerExpiresAt !== null &&
          r.offerExpiresAt > now
      );
      return found ? { ...found } : null;
    },
    async expireOverdueOffersForSlot(venueId, serviceDate, requestedTime, now) {
      let count = 0;
      for (const r of rows) {
        if (
          r.venueId === venueId &&
          r.serviceDate === serviceDate &&
          r.requestedTime === requestedTime &&
          r.status === "OFFERED" &&
          r.offerExpiresAt !== null &&
          r.offerExpiresAt <= now
        ) {
          r.status = "EXPIRED";
          r.updatedAt = now;
          count++;
        }
      }
      return count;
    },
    async markOffered(id, claimToken, offerExpiresAt) {
      const r = rows.find((row) => row.id === id && row.status === "WAITING");
      if (!r) return null;
      r.status = "OFFERED";
      r.claimToken = claimToken;
      r.offerExpiresAt = offerExpiresAt;
      r.updatedAt = new Date();
      return { ...r };
    },
    async markClaimed(id, claimToken) {
      const r = rows.find(
        (row) =>
          row.id === id &&
          row.claimToken === claimToken &&
          (row.status === "OFFERED" || row.status === "WAITING")
      );
      if (!r) return null;
      r.status = "CLAIMED";
      r.updatedAt = new Date();
      return { ...r };
    },
    async revertOffered(id, claimToken) {
      const r = rows.find(
        (row) => row.id === id && row.status === "OFFERED" && row.claimToken === claimToken
      );
      if (!r) return false;
      r.status = "WAITING";
      r.claimToken = null;
      r.offerExpiresAt = null;
      return true;
    },
    async returnToLine(id, claimToken) {
      const r = rows.find(
        (row) => row.id === id && row.status === "OFFERED" && row.claimToken === claimToken
      );
      if (!r) return false;
      r.status = "WAITING";
      r.offerExpiresAt = null;
      return true;
    },
    async markExpired(id) {
      const r = rows.find((row) => row.id === id && row.status === "OFFERED");
      if (!r) return null;
      r.status = "EXPIRED";
      r.updatedAt = new Date();
      return { ...r };
    },
    async markCancelled(id) {
      const r = rows.find(
        (row) => row.id === id && (row.status === "WAITING" || row.status === "OFFERED")
      );
      if (!r) return null;
      const previousStatus = r.status;
      r.status = "CANCELLED";
      r.claimToken = null;
      r.offerExpiresAt = null;
      r.updatedAt = new Date();
      return { entry: { ...r }, previousStatus };
    },
    async expirePastDates(venueId, todayDate) {
      let count = 0;
      for (const r of rows) {
        if (
          r.venueId === venueId &&
          (r.status === "WAITING" || r.status === "OFFERED") &&
          r.serviceDate < todayDate
        ) {
          r.status = "EXPIRED";
          count++;
        }
      }
      return count;
    },
    async listForVenue(venueId, serviceDate) {
      return rows
        .filter((r) => r.venueId === venueId && (!serviceDate || r.serviceDate === serviceDate))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => ({ ...r }));
    },
  };
  return { store, rows };
}

describe("createTimeWaitlistService (lifecycle, pipeline re-run, FIFO, expiry, claim)", () => {
  let snapshotRef: BookingSnapshot;
  let venueSettingsRef: VenueSettings;
  let notifyOffer: ReturnType<typeof vi.fn<TimeWaitlistServiceDeps["notifyOffer"]>>;
  let scheduleExpiry: ReturnType<typeof vi.fn<TimeWaitlistServiceDeps["scheduleExpiry"]>>;
  let createHold: ReturnType<typeof vi.fn<TimeWaitlistServiceDeps["createHold"]>>;
  const watchHold = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    snapshotRef = fullByReservation();
    venueSettingsRef = makeVenueSettings();
    notifyOffer = vi.fn<TimeWaitlistServiceDeps["notifyOffer"]>().mockResolvedValue(undefined);
    scheduleExpiry = vi
      .fn<TimeWaitlistServiceDeps["scheduleExpiry"]>()
      .mockResolvedValue(undefined);
    createHold = vi.fn<TimeWaitlistServiceDeps["createHold"]>().mockResolvedValue({
      success: true,
      hold: {
        id: "hold-claimed-1",
        venueId: VENUE_ID,
        tableId: TABLE_4.id,
        date: SERVICE_DATE,
        startTime: REQUESTED_START.toISOString(),
        endTime: REQUESTED_END.toISOString(),
        partySize: 2,
        sessionId: "sess-1",
        expiresAt: new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(),
        createdAt: NOW.toISOString(),
      },
    });
  });

  function buildService() {
    const { store, rows } = createInMemoryStore();
    const service = createTimeWaitlistService({
      store,
      loadSnapshot: async () => ({
        snapshot: snapshotRef,
        venueSettings: venueSettingsRef,
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
      }),
      notifyOffer,
      scheduleExpiry,
      createHold,
      watchHold,
    });
    return { service, rows, store };
  }

  it("joins on no_table and stores a WAITING entry", async () => {
    const { service, rows } = buildService();
    const res = await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Alice",
        guestPhone: "+15551112222",
      },
      NOW
    );

    expect(res.ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      serviceDate: SERVICE_DATE,
      requestedTime: REQUESTED_TIME,
      status: "WAITING",
      claimToken: null,
      offerExpiresAt: null,
    });
  });

  it("cancellation re-runs the pipeline before any hold or message; a new block in the meantime means NO offer", async () => {
    const { service, rows } = buildService();
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Alice",
        guestPhone: "+15551112222",
      },
      NOW
    );

    // Reservation cancelled, BUT a venue closure/block was added in the meantime!
    snapshotRef = makeSnapshot({
      reservations: [],
      config: baseConfig({
        availabilityBlocks: [
          {
            id: "blk-new-block",
            targetKind: "venue",
            startsOn: SERVICE_DATE,
            endsOn: SERVICE_DATE,
            repeatWeekdays: [],
            excludedDates: [],
            window: { version: 1, from: 18 * 60, to: 21 * 60 },
            source: "manual",
          },
        ],
      }),
    });

    const outcome = await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);
    expect(outcome.offered).toBeNull();
    expect(rows[0]!.status).toBe("WAITING");
    expect(notifyOffer).not.toHaveBeenCalled();
    expect(createHold).not.toHaveBeenCalled();
  });

  it("stores the guest's language and offers the time in it (#14763)", async () => {
    const { service, rows } = buildService();
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Ana",
        guestPhone: "+15550000001",
        locale: "es-MX",
      },
      NOW
    );
    expect(rows[0]?.locale).toBe("es-MX");

    snapshotRef = makeSnapshot({ reservations: [] });
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);

    expect(notifyOffer).toHaveBeenCalledWith(expect.objectContaining({ locale: "es-MX" }));
  });

  it("two waiting parties and one freed table: only the first eligible by join time is offered (30-min window, SMS only, no hold yet)", async () => {
    const { service, rows } = buildService();

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "First Guest",
        guestPhone: "+15550000001",
      },
      NOW
    );
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Second Guest",
        guestPhone: "+15550000002",
      },
      new Date(NOW.getTime() + 60_000)
    );

    // Table frees up
    snapshotRef = makeSnapshot({ reservations: [] });

    const freedAt = new Date(NOW.getTime() + 120_000);
    const outcome = await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, freedAt);

    expect(outcome.offered?.guestName).toBe("First Guest");
    expect(rows[0]!.status).toBe("OFFERED");
    expect(rows[0]!.claimToken).toBeTruthy();
    expect(rows[0]!.offerExpiresAt?.getTime()).toBe(
      freedAt.getTime() + TIME_WAITLIST_CLAIM_WINDOW_MS
    );
    expect(rows[1]!.status).toBe("WAITING");

    // Automatic SMS sent to first guest only; NO hold created until guest claims!
    expect(notifyOffer).toHaveBeenCalledTimes(1);
    expect(notifyOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        guestPhone: "+15550000001",
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
      })
    );
    expect(createHold).not.toHaveBeenCalled();
    expect(scheduleExpiry).toHaveBeenCalledTimes(1);
  });

  it("exact requested time only: freeing 19:00 does NOT offer a guest waiting for 19:30", async () => {
    const { service, rows } = buildService();
    snapshotRef = makeSnapshot({
      reservations: [
        {
          id: "res-1930",
          tableId: TABLE_4.id,
          startTime: new Date("2026-06-15T19:30:00.000Z"),
          endTime: new Date("2026-06-15T21:00:00.000Z"),
          partySize: 2,
        },
      ],
    });
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: "19:30",
        partySize: 2,
        guestName: "Late Guest",
        guestPhone: "+15550000009",
      },
      NOW
    );

    snapshotRef = makeSnapshot({ reservations: [] });
    const outcome = await service.processFreedTime(VENUE_ID, SERVICE_DATE, "19:00", NOW);

    expect(outcome.offered).toBeNull();
    expect(rows[0]!.status).toBe("WAITING");
    expect(notifyOffer).not.toHaveBeenCalled();
  });

  describe("a freed booking (#14417)", () => {
    const at = (time: string) => new Date(`${SERVICE_DATE}T${time}:00.000Z`);
    const freed = (from: string, to: string) => ({
      startTime: at(from),
      endTime: at(to),
      serviceDate: SERVICE_DATE,
    });

    async function waitFor(
      service: ReturnType<typeof buildService>["service"],
      times: Array<[time: string, name: string]>
    ) {
      for (const [requestedTime, guestName] of times) {
        const [hours, minutes] = requestedTime.split(":").map(Number);
        const start = at(requestedTime);
        snapshotRef = makeSnapshot({
          reservations: [
            {
              id: "res-blocking",
              tableId: TABLE_4.id,
              startTime: start,
              endTime: new Date(start.getTime() + 90 * 60_000),
              partySize: 2,
            },
          ],
        });
        const joined = await service.join(
          VENUE_ID,
          {
            serviceDate: SERVICE_DATE,
            requestedTime,
            partySize: 2,
            guestName,
            guestPhone: `+1555000${hours}${minutes}`,
          },
          NOW
        );
        expect(joined.ok).toBe(true);
      }
      snapshotRef = makeSnapshot({ reservations: [] });
    }

    it("offers a guest the time they asked for when an overlapping booking goes", async () => {
      const { service } = buildService();
      await waitFor(service, [["19:00", "Seven Guest"]]);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("18:45", "20:15"), NOW);

      expect(offered).toMatchObject({ guestName: "Seven Guest", requestedTime: "19:00" });
      expect(notifyOffer).toHaveBeenCalledTimes(1);
      expect(notifyOffer).toHaveBeenCalledWith(expect.objectContaining({ requestedTime: "19:00" }));
    });

    it("offers a guest whose own visit would have run into the freed booking", async () => {
      const { service } = buildService();
      await waitFor(service, [["18:00", "Early Guest"]]);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

      expect(offered?.guestName).toBe("Early Guest");
    });

    it("checks a time far enough ahead that only a longer visit would reach the booking", async () => {
      const { service } = buildService();
      await waitFor(service, [["17:00", "Large Party"]]);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

      expect(offered?.guestName).toBe("Large Party");
    });

    it("makes one offer, to the guest waiting longest across those times", async () => {
      const { service, rows } = buildService();
      await waitFor(service, [
        ["19:30", "First In Line"],
        ["19:00", "Second In Line"],
      ]);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

      expect(offered?.guestName).toBe("First In Line");
      expect(notifyOffer).toHaveBeenCalledTimes(1);
      expect(rows.map((r) => r.status)).toEqual(["OFFERED", "WAITING"]);
    });

    it("skips a time already on offer and goes on to the next", async () => {
      const { service, rows } = buildService();
      await waitFor(service, [
        ["19:00", "Offered Guest"],
        ["19:00", "Same Time"],
        ["19:30", "Other Time"],
      ]);
      await service.processFreedTime(VENUE_ID, SERVICE_DATE, "19:00", NOW);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

      expect(offered?.guestName).toBe("Other Time");
      expect(rows.map((r) => r.status)).toEqual(["OFFERED", "WAITING", "OFFERED"]);
    });

    describe("a guest who booked the table they were offered (#14922)", () => {
      it("is passed over for the day's other times, and keeps their place", async () => {
        const { service, rows, store } = buildService();
        await waitFor(service, [
          ["19:30", "Booked Guest"],
          ["19:00", "Next Guest"],
        ]);
        store.findAlreadyBooked = async () => new Set([rows[0]!.id]);

        const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

        expect(offered?.guestName).toBe("Next Guest");
        expect(notifyOffer).toHaveBeenCalledTimes(1);
        expect(rows.map((r) => r.status)).toEqual(["WAITING", "OFFERED"]);
      });

      it("never costs anyone an offer when bookings can't be read", async () => {
        const { service, store } = buildService();
        const logged = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await waitFor(service, [["19:00", "Waiting Guest"]]);
        store.findAlreadyBooked = async () => {
          throw new Error("database is away");
        };

        const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

        expect(offered?.guestName).toBe("Waiting Guest");
        expect(logged).toHaveBeenCalledOnce();
        logged.mockRestore();
      });
    });

    it("leaves guests alone whose time the booking did not touch", async () => {
      const { service } = buildService();
      await waitFor(service, [["20:30", "Straight After"]]);

      const { offered } = await service.onBookingFreed(VENUE_ID, freed("19:00", "20:30"), NOW);

      expect(offered).toBeNull();
      expect(notifyOffer).not.toHaveBeenCalled();
    });

    describe("when the offer comes to nothing (#14893)", () => {
      const AFTER_OFFER = new Date(NOW.getTime() + 31 * 60_000);

      async function firstOffered(times: Array<[time: string, name: string]>) {
        const built = buildService();
        await waitFor(built.service, times);
        const { offered } = await built.service.onBookingFreed(
          VENUE_ID,
          freed("18:45", "20:15"),
          NOW
        );
        expect(offered?.guestName).toBe(times[0]![1]);
        return { ...built, first: offered! };
      }

      it("offers the table to a guest waiting for a nearby time once it runs out", async () => {
        const { service, first } = await firstOffered([
          ["18:30", "Ana"],
          ["19:00", "Ben"],
        ]);

        const { offered } = await service.handleOfferExpiry(VENUE_ID, first.id, AFTER_OFFER);

        expect(offered).toMatchObject({ guestName: "Ben", requestedTime: "19:00" });
      });

      it("offers it to them when the guest leaves", async () => {
        const { service, rows, first } = await firstOffered([
          ["18:30", "Ana"],
          ["19:00", "Ben"],
        ]);

        await service.leave(VENUE_ID, first.id, NOW);

        expect(rows.map((row) => row.status)).toEqual(["CANCELLED", "OFFERED"]);
      });

      it("offers it to them when the guest's own table has gone", async () => {
        const { service, rows, first } = await firstOffered([
          ["18:30", "Ana"],
          ["21:00", "Ben"],
        ]);
        snapshotRef = makeSnapshot({
          reservations: [
            {
              id: "res-other",
              tableId: TABLE_4.id,
              startTime: at("18:30"),
              endTime: at("20:00"),
              partySize: 2,
            },
          ],
        });

        await service.claimOffer(VENUE_ID, first.claimToken!, NOW);

        expect(rows.map((row) => row.status)).toEqual(["WAITING", "OFFERED"]);
      });

      it("reaches everyone the booking was in the way of, however far from the first offer", async () => {
        const { service, rows } = buildService();
        await waitFor(service, [
          ["17:00", "Ana"],
          ["21:00", "Ben"],
        ]);
        const { offered: first } = await service.onBookingFreed(
          VENUE_ID,
          freed("18:00", "21:30"),
          NOW
        );
        expect(first?.guestName).toBe("Ana");

        await service.handleOfferExpiry(VENUE_ID, first!.id, AFTER_OFFER);

        expect(rows.map((row) => row.status)).toEqual(["EXPIRED", "OFFERED"]);
      });
    });

    it("counts a booking after midnight from its own service day", async () => {
      const { service } = buildService();
      await waitFor(service, [["19:00", "Evening Guest"]]);
      const nextDay = (time: string) => new Date(at(time).getTime() + 24 * 60 * 60_000);

      const { offered } = await service.onBookingFreed(
        VENUE_ID,
        { startTime: nextDay("19:00"), endTime: nextDay("20:30"), serviceDate: SERVICE_DATE },
        NOW
      );

      expect(offered).toBeNull();
    });
  });

  it("an expired offer transitions to EXPIRED and passes to the next waiting entry", async () => {
    const { service, rows } = buildService();

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "First Guest",
        guestPhone: "+15550000001",
      },
      NOW
    );
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Second Guest",
        guestPhone: "+15550000002",
      },
      new Date(NOW.getTime() + 60_000)
    );

    snapshotRef = makeSnapshot({ reservations: [] });
    const tOffer = new Date(NOW.getTime() + 120_000);
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, tOffer);

    expect(rows[0]!.status).toBe("OFFERED");
    expect(rows[1]!.status).toBe("WAITING");

    // 31 minutes later, first guest's offer expires
    const tExpired = new Date(tOffer.getTime() + TIME_WAITLIST_CLAIM_WINDOW_MS + 60_000);
    await service.handleOfferExpiry(VENUE_ID, rows[0]!.id, tExpired);

    expect(rows[0]!.status).toBe("EXPIRED");
    expect(rows[1]!.status).toBe("OFFERED");
    expect(notifyOffer).toHaveBeenCalledTimes(2);
    expect(notifyOffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ guestPhone: "+15550000002" })
    );
  });

  it("entries for past dates are ended (EXPIRED)", async () => {
    const { service, rows } = buildService();

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Past Guest",
        guestPhone: "+15550000001",
      },
      NOW
    );

    // Next day after SERVICE_DATE
    const dayAfter = new Date("2026-06-16T08:00:00.000Z");
    const expiredCount = await service.expirePastDateEntries(VENUE_ID, dayAfter);

    expect(expiredCount).toBe(1);
    expect(rows[0]!.status).toBe("EXPIRED");
  });

  it("claiming an offer re-runs the pipeline and creates a hold only when the guest opens the claim link", async () => {
    const { service, rows } = buildService();

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Alice",
        guestPhone: "+15550000001",
      },
      NOW
    );

    snapshotRef = makeSnapshot({ reservations: [] });
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);
    const claimToken = rows[0]!.claimToken!;
    expect(createHold).not.toHaveBeenCalled();

    const claim = await service.claimOffer(
      VENUE_ID,
      claimToken,
      new Date(NOW.getTime() + 5 * 60 * 1000)
    );
    expect(claim.ok).toBe(true);
    expect(createHold).toHaveBeenCalledTimes(1);
    expect(rows[0]!.status).toBe("CLAIMED");
    expect(watchHold).toHaveBeenCalledWith(expect.objectContaining({ id: "hold-claimed-1" }));
  });

  it("guest leaving ends the entry (CANCELLED) and passes an active offer to the next party", async () => {
    const { service, rows } = buildService();

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "First Guest",
        guestPhone: "+15550000001",
      },
      NOW
    );
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Second Guest",
        guestPhone: "+15550000002",
      },
      new Date(NOW.getTime() + 60_000)
    );

    snapshotRef = makeSnapshot({ reservations: [] });
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);

    const left = await service.leave(VENUE_ID, rows[0]!.id, NOW);
    expect(left?.status).toBe("CANCELLED");
    expect(rows[0]!.status).toBe("CANCELLED");
    expect(rows[1]!.status).toBe("OFFERED");
  });

  it("gives the place back and offers the next guest when the text can't be sent (#14261)", async () => {
    const { store, rows } = createInMemoryStore();
    const service = createTimeWaitlistService({
      store,
      loadSnapshot: async () => ({
        snapshot: snapshotRef,
        venueSettings: venueSettingsRef,
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
      }),
      notifyOffer,
      scheduleExpiry,
      createHold,
    });
    const join = (guestName: string, guestPhone: string, at: Date) =>
      service.join(
        VENUE_ID,
        {
          serviceDate: SERVICE_DATE,
          requestedTime: REQUESTED_TIME,
          partySize: 2,
          guestName,
          guestPhone,
        },
        at
      );
    await join("First Guest", "+15550000001", NOW);
    await join("Second Guest", "+15550000002", new Date(NOW.getTime() + 60_000));
    vi.mocked(notifyOffer).mockRejectedValueOnce(new Error("undeliverable"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    snapshotRef = makeSnapshot({ reservations: [] });
    const outcome = await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);

    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(outcome.offered?.guestName).toBe("Second Guest");
    expect(rows.find((row) => row.guestName === "First Guest")).toMatchObject({
      status: "WAITING",
      claimToken: null,
      offerExpiresAt: null,
    });
    expect(scheduleExpiry).toHaveBeenCalledTimes(1);
  });

  it("stops offering immediately when markOffered hits a P2002 unique-slot conflict", async () => {
    const { store, rows } = createInMemoryStore();
    const p2002 = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const markOffered = vi.spyOn(store, "markOffered").mockRejectedValue(p2002);
    const service = createTimeWaitlistService({
      store,
      loadSnapshot: async () => ({
        snapshot: snapshotRef,
        venueSettings: venueSettingsRef,
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
      }),
      notifyOffer,
      scheduleExpiry,
      createHold,
    });

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "First Guest",
        guestPhone: "+15550000001",
      },
      NOW
    );
    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Second Guest",
        guestPhone: "+15550000002",
      },
      new Date(NOW.getTime() + 60_000)
    );

    snapshotRef = makeSnapshot({ reservations: [] });
    const outcome = await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);

    expect(outcome.offered).toBeNull();
    expect(markOffered).toHaveBeenCalledTimes(1);
    expect(notifyOffer).not.toHaveBeenCalled();
    expect(rows.every((r) => r.status === "WAITING")).toBe(true);
  });

  describe("an offered table that has gone (#14640)", () => {
    const joinAs = async (
      service: ReturnType<typeof createTimeWaitlistService>,
      guestName: string,
      partySize = 2,
      at: Date = NOW
    ) =>
      service.join(
        VENUE_ID,
        {
          serviceDate: SERVICE_DATE,
          requestedTime: REQUESTED_TIME,
          partySize,
          guestName,
          guestPhone: "+15550000001",
        },
        at
      );
    const LATER = new Date(NOW.getTime() + 5 * 60 * 1000);
    /** Joining needs a full time, so the free snapshot is put back afterwards. */
    const joinLater = async (service: ReturnType<typeof createTimeWaitlistService>) => {
      const free = snapshotRef;
      snapshotRef = fullByReservation();
      await joinAs(service, "Bob", 2, LATER);
      snapshotRef = free;
    };

    async function offered() {
      const { store, rows } = createInMemoryStore();
      const service = createTimeWaitlistService({
        store,
        loadSnapshot: async () => ({
          snapshot: snapshotRef,
          venueSettings: venueSettingsRef,
          venueName: "The Oak Table",
          venueSlug: "the-oak-table",
        }),
        notifyOffer,
        scheduleExpiry,
        createHold,
      });
      await joinAs(service, "Alice");
      snapshotRef = makeSnapshot({ reservations: [] });
      await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);
      return { store, rows, service, claimToken: rows[0]!.claimToken! };
    }

    it("keeps the guest's place when someone else booked it first, and offers them the next one", async () => {
      const { rows, service, claimToken } = await offered();
      snapshotRef = fullByReservation();

      const claim = await service.claimOffer(VENUE_ID, claimToken, LATER);
      expect(claim).toMatchObject({ ok: false, reason: "no_longer_available", keptPlace: true });
      expect(rows[0]).toMatchObject({ status: "WAITING", offerExpiresAt: null });

      // The same link, opened again, says the same thing.
      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toMatchObject({
        reason: "no_longer_available",
        keptPlace: true,
      });
      expect(createHold).not.toHaveBeenCalled();

      snapshotRef = makeSnapshot({ reservations: [] });
      const next = await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, LATER);
      expect(next.offered?.guestName).toBe("Alice");
    });

    it("offers the time at once to a later guest who still fits", async () => {
      const { rows, service, claimToken } = await offered();
      const small: EngineTable = { ...TABLE_4, id: "table-small", name: "Small", maxCovers: 1 };
      snapshotRef = fullByReservation({
        tables: [TABLE_4, small],
        reservations: [
          ...fullByReservation().reservations,
          { ...fullByReservation().reservations[0]!, id: "res-small", tableId: small.id },
        ],
      });
      await joinAs(service, "Solo", 1, LATER);
      snapshotRef = fullByReservation({ tables: [TABLE_4, small] });

      await service.claimOffer(VENUE_ID, claimToken, LATER);
      expect(rows.map((row) => [row.guestName, row.status])).toEqual([
        ["Alice", "WAITING"],
        ["Solo", "OFFERED"],
      ]);
    });

    it("keeps the guest's place when the table goes between the check and the hold", async () => {
      const { rows, service, claimToken } = await offered();
      await joinLater(service);
      createHold.mockResolvedValueOnce({ success: false } as CreateHoldResult);

      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toMatchObject({
        reason: "no_longer_available",
        keptPlace: true,
      });
      // The next guest is offered the time, and the first is not texted about it a second time.
      expect(rows.map((row) => [row.guestName, row.status])).toEqual([
        ["Alice", "WAITING"],
        ["Bob", "OFFERED"],
      ]);
    });

    it("says so when the guest already claimed the table (#14647)", async () => {
      const { service, claimToken } = await offered();
      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toMatchObject({ ok: true });
      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toEqual({
        ok: false,
        reason: "already_claimed",
      });
    });

    it("lets the guest tap again when making the hold failed", async () => {
      const { service, claimToken } = await offered();
      createHold.mockRejectedValueOnce(new Error("db connection lost"));

      await expect(service.claimOffer(VENUE_ID, claimToken, LATER)).rejects.toThrow(
        "db connection lost"
      );
      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toMatchObject({ ok: true });
    });

    it("schedules each offer's own expiry", async () => {
      const { service, claimToken } = await offered();
      snapshotRef = fullByReservation();
      await service.claimOffer(VENUE_ID, claimToken, LATER);
      snapshotRef = makeSnapshot({ reservations: [] });
      await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, LATER);

      const jobIds = scheduleExpiry.mock.calls.map(([job]) => job.jobId);
      expect(jobIds).toHaveLength(2);
      expect(new Set(jobIds).size).toBe(2);
      expect(jobIds.join()).not.toContain(claimToken);
    });

    it("a second tap never undoes a claim that is going through", async () => {
      const { rows, service, claimToken } = await offered();
      createHold.mockImplementationOnce(async () => {
        // The first tap's own hold now fills the table.
        snapshotRef = fullByReservation();
        expect((await service.claimOffer(VENUE_ID, claimToken, LATER)).ok).toBe(false);
        return { success: true, hold: { id: "hold-claimed-1" } } as CreateHoldResult;
      });

      expect(await service.claimOffer(VENUE_ID, claimToken, LATER)).toMatchObject({ ok: true });
      expect(rows[0]!.status).toBe("CLAIMED");
      expect(createHold).toHaveBeenCalledTimes(1);
    });
  });

  it("releases the newly created hold if markClaimed loses a race during claimOffer", async () => {
    const { store, rows } = createInMemoryStore();
    const releaseHold = vi.fn().mockResolvedValue(true);
    const service = createTimeWaitlistService({
      store,
      loadSnapshot: async () => ({
        snapshot: snapshotRef,
        venueSettings: venueSettingsRef,
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
      }),
      notifyOffer,
      scheduleExpiry,
      createHold,
      releaseHold,
    });

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Alice",
        guestPhone: "+15550000001",
      },
      NOW
    );
    snapshotRef = makeSnapshot({ reservations: [] });
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);
    const claimToken = rows[0]!.claimToken!;

    const markClaimed = vi.spyOn(store, "markClaimed").mockResolvedValueOnce(null);

    const claim = await service.claimOffer(
      VENUE_ID,
      claimToken,
      new Date(NOW.getTime() + 5 * 60 * 1000)
    );

    expect(claim).toEqual({ ok: false, reason: "not_offered" });
    expect(createHold).toHaveBeenCalledTimes(1);
    expect(releaseHold).toHaveBeenCalledWith("hold-claimed-1", expect.any(String));
    // The claim keeps the session its hold, and so its booking, belongs to (#14922).
    expect(markClaimed.mock.calls[0]?.[2]).toBe(createHold.mock.calls[0]?.[1]);
  });

  it("releases the newly created hold and rethrows if markClaimed throws during claimOffer", async () => {
    const { store, rows } = createInMemoryStore();
    const releaseHold = vi.fn().mockResolvedValue(true);
    const service = createTimeWaitlistService({
      store,
      loadSnapshot: async () => ({
        snapshot: snapshotRef,
        venueSettings: venueSettingsRef,
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
      }),
      notifyOffer,
      scheduleExpiry,
      createHold,
      releaseHold,
    });

    await service.join(
      VENUE_ID,
      {
        serviceDate: SERVICE_DATE,
        requestedTime: REQUESTED_TIME,
        partySize: 2,
        guestName: "Alice",
        guestPhone: "+15550000001",
      },
      NOW
    );
    snapshotRef = makeSnapshot({ reservations: [] });
    await service.processFreedTime(VENUE_ID, SERVICE_DATE, REQUESTED_TIME, NOW);
    const claimToken = rows[0]!.claimToken!;

    vi.spyOn(store, "markClaimed").mockRejectedValueOnce(new Error("db connection lost"));

    await expect(
      service.claimOffer(VENUE_ID, claimToken, new Date(NOW.getTime() + 5 * 60 * 1000))
    ).rejects.toThrow("db connection lost");
    expect(createHold).toHaveBeenCalledTimes(1);
    expect(releaseHold).toHaveBeenCalledWith("hold-claimed-1", expect.any(String));
  });
});

describe("createDefaultTimeWaitlistService markCancelled race", () => {
  afterEach(() => {
    vi.mocked(prisma.timeWaitlistEntry.findUnique).mockReset();
    vi.mocked(prisma.timeWaitlistEntry.update).mockReset();
    vi.mocked(prisma.venue.findUnique).mockReset();
  });

  const waitingEntry = (): TimeWaitlistEntryRecord => ({
    id: "tw-race-1",
    venueId: VENUE_ID,
    serviceDate: SERVICE_DATE,
    requestedTime: REQUESTED_TIME,
    partySize: 2,
    guestName: "Alice",
    guestPhone: "+15550000001",
    status: "WAITING",
    claimToken: null,
    offerExpiresAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  });

  it("retries against OFFERED and triggers processFreedTime when a WAITING entry is offered mid-leave", async () => {
    const entry = waitingEntry();
    const p2025 = Object.assign(new Error("Not found"), { code: "P2025" });
    vi.spyOn(prisma.timeWaitlistEntry, "findUnique").mockResolvedValue(entry as never);
    const updateSpy = vi
      .spyOn(prisma.timeWaitlistEntry, "update")
      .mockRejectedValueOnce(p2025)
      .mockResolvedValueOnce({
        ...entry,
        status: "CANCELLED",
        claimToken: null,
        offerExpiresAt: null,
      } as never);
    const waitingSpy = vi.spyOn(prisma.timeWaitlistEntry, "findMany").mockResolvedValue([]);

    const service = createDefaultTimeWaitlistService({
      notifyOffer: vi.fn().mockResolvedValue(undefined),
      scheduleExpiry: vi.fn().mockResolvedValue(undefined),
    });

    const result = await service.leave(VENUE_ID, "tw-race-1", NOW);

    expect(result?.status).toBe("CANCELLED");
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenNthCalledWith(1, {
      where: { id: "tw-race-1", status: "WAITING" },
      data: { status: "CANCELLED", claimToken: null, offerExpiresAt: null },
    });
    expect(updateSpy).toHaveBeenNthCalledWith(2, {
      where: { id: "tw-race-1", status: "OFFERED" },
      data: { status: "CANCELLED", claimToken: null, offerExpiresAt: null },
    });
    expect(waitingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { venueId: VENUE_ID, serviceDate: SERVICE_DATE, status: "WAITING" },
      })
    );
  });

  it("returns null when both WAITING and OFFERED CAS updates hit P2025", async () => {
    const entry = waitingEntry();
    const p2025 = Object.assign(new Error("Not found"), { code: "P2025" });
    vi.spyOn(prisma.timeWaitlistEntry, "findUnique").mockResolvedValue(entry as never);
    vi.spyOn(prisma.timeWaitlistEntry, "update")
      .mockRejectedValueOnce(p2025)
      .mockRejectedValueOnce(p2025);

    const service = createDefaultTimeWaitlistService({
      notifyOffer: vi.fn().mockResolvedValue(undefined),
      scheduleExpiry: vi.fn().mockResolvedValue(undefined),
    });

    expect(await service.leave(VENUE_ID, "tw-race-1", NOW)).toBeNull();
  });
});
