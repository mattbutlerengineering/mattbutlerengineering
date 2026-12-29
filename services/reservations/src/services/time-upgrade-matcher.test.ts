import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueSettings } from "@mbe/types";

const mockTx = {
  venue: { findUnique: vi.fn() },
  reservation: { findFirst: vi.fn(), updateMany: vi.fn() },
  reservationHold: { findFirst: vi.fn() },
  reservationEvent: { create: vi.fn() },
  reservationTimeUpgradeAuthorization: { updateMany: vi.fn() },
  reservationTimeUpgradeNotification: { create: vi.fn() },
  reservationTimeUpgradeOpeningEvent: { findUnique: vi.fn(), create: vi.fn() },
  $queryRaw: vi.fn(),
};

vi.mock("./database.js", () => ({
  prisma: {
    venue: { findUnique: vi.fn() },
    table: { findMany: vi.fn() },
    reservationTimeUpgradeAuthorization: { findMany: vi.fn() },
    reservationTimeUpgradeOpeningEvent: { findUnique: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: typeof mockTx) => unknown) => cb(mockTx)),
  },
}));

vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: vi.fn(
    async (_client: unknown, _venueId: unknown, work: (tx: typeof mockTx) => unknown) =>
      work(mockTx)
  ),
}));

vi.mock("./book-slot.js", () => ({
  bookSlot: vi.fn(),
}));

vi.mock("./availability-snapshot.js", () => ({
  loadAvailabilitySnapshot: vi.fn(),
}));

import type * as AvailabilityModule from "@mbe/availability";

vi.mock("@mbe/availability", async () => {
  const actual = await vi.importActual<typeof AvailabilityModule>("@mbe/availability");
  return {
    ...actual,
    runPipeline: vi.fn(() => ({ outcome: "available", steps: [] })),
    runPipelineV2: vi.fn(() => ({ outcome: "available", steps: [] })),
    turnMinutesAtV2: vi.fn(),
  };
});

import { prisma } from "./database.js";
import { bookSlot } from "./book-slot.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { runPipeline, turnMinutesAtV2 } from "@mbe/availability";
import {
  TIME_UPGRADE_NOTIFICATION_KIND,
  TIME_UPGRADE_SYSTEM_ACTOR,
  checkTimeUpgradeCommitTerms,
  compareUpgradeCandidates,
  evaluateTimeUpgradeOpening,
  resolveCandidateTargetTables,
  type TimeUpgradeAuthorizationSnapshot,
  type TimeUpgradeOpeningEventInput,
  type TimeUpgradeReservationSnapshot,
  type TimeUpgradeTableRecord,
  type TimeUpgradeVenueSnapshot,
} from "./time-upgrade-matcher.js";

const VENUE_ID = "venue-1";
const SERVICE_DATE = "2026-07-10";
const NOW = new Date("2026-07-10T16:00:00.000Z");
// America/New_York in July is EDT (UTC-4): 19:00 local = 23:00Z, 18:00 local = 22:00Z
const TARGET_START = new Date("2026-07-10T22:00:00.000Z");
const TARGET_END = new Date("2026-07-10T23:30:00.000Z");
const ORIG_START = new Date("2026-07-10T23:00:00.000Z");
const ORIG_END = new Date("2026-07-11T00:30:00.000Z");
const EXPIRES_AT = new Date("2026-07-10T20:00:00.000Z");
const UPDATED_AT = new Date("2026-07-10T12:00:00.000Z");

function makeTable(overrides: Partial<TimeUpgradeTableRecord> = {}): TimeUpgradeTableRecord {
  return {
    id: "table-target",
    venueId: VENUE_ID,
    isActive: true,
    capacity: 4,
    minCovers: 2,
    maxCovers: 4,
    priority: 10,
    features: [],
    upgradeFeeCents: null,
    minimumSpendCents: null,
    ...overrides,
  };
}

function makeVenue(overrides: Partial<TimeUpgradeVenueSnapshot> = {}): TimeUpgradeVenueSnapshot {
  return {
    id: VENUE_ID,
    timeUpgradeMode: "ACTIVE",
    ianaTimezone: "America/New_York",
    settings: null,
    ...overrides,
  };
}

function makeReservation(
  overrides: Partial<TimeUpgradeReservationSnapshot> = {}
): TimeUpgradeReservationSnapshot {
  return {
    id: "res-1",
    venueId: VENUE_ID,
    status: "CONFIRMED",
    date: new Date(`${SERVICE_DATE}T00:00:00.000Z`),
    startTime: ORIG_START,
    endTime: ORIG_END,
    partySize: 4,
    tableId: "table-orig",
    combinationId: null,
    eventId: null,
    experience: null,
    preferredSectionId: null,
    seatingPreference: null,
    overrideReason: null,
    overrideLimits: [],
    memberWindow: false,
    updatedAt: UPDATED_AT,
    hasDeposit: false,
    guestEmail: "ada@example.com",
    guestPhone: null,
    ...overrides,
  };
}

function makeAuth(
  overrides: Partial<TimeUpgradeAuthorizationSnapshot> = {}
): TimeUpgradeAuthorizationSnapshot {
  return {
    id: "auth-1",
    venueId: VENUE_ID,
    reservationId: "res-1",
    status: "ACTIVE",
    explicitOptIn: true,
    serviceDate: SERVICE_DATE,
    originalStartTime: ORIG_START,
    originalEndTime: ORIG_END,
    targetStartTime: TARGET_START,
    targetEndTime: TARGET_END,
    targetLocalTime: "18:00",
    ianaTimezone: "America/New_York",
    partySize: 4,
    durationMinutes: 90,
    version: 1,
    authorizedAt: new Date("2026-07-10T14:00:00.000Z"),
    expiresAt: EXPIRES_AT,
    ...overrides,
  };
}

function makeOpening(
  overrides: Partial<TimeUpgradeOpeningEventInput> = {}
): TimeUpgradeOpeningEventInput {
  return {
    eventKey: "cancel:res-cancelled",
    venueId: VENUE_ID,
    source: "cancellation",
    serviceDate: SERVICE_DATE,
    slotStartTime: TARGET_START,
    slotEndTime: TARGET_END,
    tableId: "table-target",
    sourceReservationId: "res-cancelled",
    occurredAt: NOW,
    now: NOW,
    ...overrides,
  };
}

function makeCandidateDbRow(
  overrides: {
    authId?: string;
    resId?: string;
    authorizedAt?: Date;
    expiresAt?: Date;
    version?: number;
    partySize?: number;
    tableId?: string;
    hasDeposit?: boolean;
    updatedAt?: Date;
  } = {}
) {
  const authId = overrides.authId ?? "auth-1";
  const resId = overrides.resId ?? "res-1";
  const partySize = overrides.partySize ?? 4;
  const origTableId = overrides.tableId ?? "table-orig";
  return {
    id: authId,
    venueId: VENUE_ID,
    reservationId: resId,
    status: "ACTIVE" as const,
    explicitOptIn: true,
    serviceDate: SERVICE_DATE,
    originalStartTime: ORIG_START,
    originalEndTime: ORIG_END,
    targetStartTime: TARGET_START,
    targetEndTime: TARGET_END,
    targetLocalTime: "18:00",
    ianaTimezone: "America/New_York",
    partySize,
    durationMinutes: 90,
    version: overrides.version ?? 1,
    authorizedAt: overrides.authorizedAt ?? new Date("2026-07-10T14:00:00.000Z"),
    expiresAt: overrides.expiresAt ?? EXPIRES_AT,
    reservation: {
      id: resId,
      venueId: VENUE_ID,
      status: "CONFIRMED",
      date: new Date(`${SERVICE_DATE}T00:00:00.000Z`),
      startTime: ORIG_START,
      endTime: ORIG_END,
      partySize,
      tableId: origTableId,
      combinationId: null,
      eventId: null,
      experience: null,
      preferredSectionId: null,
      seatingPreference: null,
      overrideReason: null,
      overrideLimits: [],
      memberWindow: false,
      updatedAt: overrides.updatedAt ?? UPDATED_AT,
      guestEmail: "ada@example.com",
      guestPhone: null,
      deposit: overrides.hasDeposit ? { id: "dep-1" } : null,
      table: makeTable({ id: origTableId }),
    },
  };
}

function setupHappyGuardMocks(
  row: ReturnType<typeof makeCandidateDbRow>,
  venueOverrides: Record<string, unknown> = {},
  targetTableOverrides: Partial<TimeUpgradeTableRecord> = {}
) {
  mockTx.venue.findUnique.mockResolvedValue({
    id: VENUE_ID,
    timeUpgradeMode: "ACTIVE",
    hostEmergencyClose: false,
    ianaTimezone: "America/New_York",
    settings: null,
    ...venueOverrides,
  });
  mockTx.reservationTimeUpgradeOpeningEvent.findUnique.mockResolvedValue(null);
  mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
  mockTx.reservationHold.findFirst.mockResolvedValue(null);
  mockTx.$queryRaw
    .mockResolvedValueOnce([row.reservation.table])
    .mockResolvedValueOnce([makeTable({ id: "table-target", ...targetTableOverrides })])
    .mockResolvedValueOnce([
      {
        id: row.reservation.id,
        venueId: row.reservation.venueId,
        status: row.reservation.status,
        date: row.reservation.date,
        startTime: row.reservation.startTime,
        endTime: row.reservation.endTime,
        partySize: row.reservation.partySize,
        tableId: row.reservation.tableId,
        combinationId: row.reservation.combinationId,
        eventId: row.reservation.eventId,
        experience: row.reservation.experience,
        preferredSectionId: row.reservation.preferredSectionId,
        seatingPreference: row.reservation.seatingPreference,
        overrideReason: row.reservation.overrideReason,
        overrideLimits: row.reservation.overrideLimits,
        memberWindow: row.reservation.memberWindow,
        updatedAt: row.reservation.updatedAt,
        guestEmail: row.reservation.guestEmail,
        guestPhone: row.reservation.guestPhone,
      },
    ])
    .mockResolvedValueOnce([
      {
        id: row.id,
        venueId: row.venueId,
        reservationId: row.reservationId,
        status: row.status,
        explicitOptIn: row.explicitOptIn,
        serviceDate: row.serviceDate,
        originalStartTime: row.originalStartTime,
        originalEndTime: row.originalEndTime,
        targetStartTime: row.targetStartTime,
        targetEndTime: row.targetEndTime,
        targetLocalTime: row.targetLocalTime,
        ianaTimezone: row.ianaTimezone,
        partySize: row.partySize,
        durationMinutes: row.durationMinutes,
        version: row.version,
        authorizedAt: row.authorizedAt,
        expiresAt: row.expiresAt,
      },
    ])
    .mockResolvedValueOnce(row.reservation.deposit ? [{ id: "dep-1" }] : []);
}

describe("compareUpgradeCandidates", () => {
  it("breaks ties by authorizedAt, then tighter party-size fit, then authorization.id", () => {
    const t1 = new Date("2026-07-10T13:00:00.000Z");
    const t2 = new Date("2026-07-10T14:00:00.000Z");

    const earlier = {
      authorization: makeAuth({ id: "z-auth", authorizedAt: t1, partySize: 2 }),
      targetTable: makeTable({ capacity: 6, maxCovers: 6 }),
    };
    const tighterFit = {
      authorization: makeAuth({ id: "z-fit", authorizedAt: t2, partySize: 4 }),
      targetTable: makeTable({ capacity: 4, maxCovers: 4 }),
    };
    const looserFitA = {
      authorization: makeAuth({ id: "a-loose", authorizedAt: t2, partySize: 2 }),
      targetTable: makeTable({ capacity: 4, maxCovers: 4 }),
    };
    const looserFitB = {
      authorization: makeAuth({ id: "b-loose", authorizedAt: t2, partySize: 2 }),
      targetTable: makeTable({ capacity: 4, maxCovers: 4 }),
    };

    const sorted = [looserFitB, tighterFit, looserFitA, earlier].sort(compareUpgradeCandidates);
    expect(sorted.map((c) => c.authorization.id)).toEqual([
      "z-auth",
      "z-fit",
      "a-loose",
      "b-loose",
    ]);
  });
});

describe("resolveCandidateTargetTables", () => {
  it("excludes ineligible tables and honors openingTableId", () => {
    const tables = [
      makeTable({ id: "priced", upgradeFeeCents: 2500 }),
      makeTable({ id: "minspend", minimumSpendCents: 10000 }),
      makeTable({ id: "featured", features: ["patio"] }),
      makeTable({ id: "inactive", isActive: false }),
      makeTable({ id: "other-venue", venueId: "venue-2" }),
      makeTable({ id: "too-small", capacity: 2, maxCovers: 2 }),
      makeTable({ id: "ok-low", priority: 1, capacity: 4 }),
      makeTable({ id: "ok-high", priority: 20, capacity: 4 }),
    ];

    expect(
      resolveCandidateTargetTables(tables, { venueId: VENUE_ID, partySize: 4 }).map((t) => t.id)
    ).toEqual(["ok-high", "ok-low"]);

    expect(
      resolveCandidateTargetTables(tables, {
        venueId: VENUE_ID,
        partySize: 4,
        openingTableId: "ok-low",
      }).map((t) => t.id)
    ).toEqual(["ok-low"]);
  });
});

describe("checkTimeUpgradeCommitTerms", () => {
  const baseInput = () => ({
    venue: makeVenue(),
    authorization: makeAuth(),
    reservation: makeReservation(),
    originalTable: makeTable({ id: "table-orig" }),
    targetTable: makeTable({ id: "table-target" }),
    expectedAuthVersion: 1,
    expectedReservationUpdatedAt: UPDATED_AT,
    expectedReservationTableId: "table-orig",
    slotStartTime: TARGET_START,
    serviceDate: SERVICE_DATE,
    now: NOW,
    requireActiveMode: true,
    requiredDurationMinutes: 90,
  });

  it("accepts a valid candidate", () => {
    expect(checkTimeUpgradeCommitTerms(baseInput())).toEqual({ ok: true });
  });

  it("refuses before commit when no supported contact method is available", () => {
    expect(
      checkTimeUpgradeCommitTerms({
        ...baseInput(),
        reservation: makeReservation({ guestEmail: null, guestPhone: null }),
        availableChannels: { emailEnabled: true, smsEnabled: true },
      })
    ).toEqual({ ok: false, reason: "no_contact_method" });

    expect(
      checkTimeUpgradeCommitTerms({
        ...baseInput(),
        reservation: makeReservation({ guestEmail: null, guestPhone: "+15551234567" }),
        availableChannels: { emailEnabled: true, smsEnabled: false },
      })
    ).toEqual({ ok: false, reason: "no_contact_method" });

    expect(
      checkTimeUpgradeCommitTerms({
        ...baseInput(),
        reservation: makeReservation({ guestEmail: "ada@example.com", guestPhone: null }),
        availableChannels: { emailEnabled: false, smsEnabled: true },
      })
    ).toEqual({ ok: false, reason: "no_contact_method" });

    expect(
      checkTimeUpgradeCommitTerms({
        ...baseInput(),
        reservation: makeReservation({ guestEmail: null, guestPhone: "+15551234567" }),
        availableChannels: { emailEnabled: false, smsEnabled: true },
      })
    ).toEqual({ ok: true });
  });

  it.each([
    ["venue_paused", { venue: makeVenue({ timeUpgradeMode: "OBSERVATION" }) }],
    ["timezone_changed", { venue: makeVenue({ ianaTimezone: "America/Chicago" }) }],
    ["auth_not_active", { authorization: makeAuth({ status: "WITHDRAWN" }) }],
    ["auth_version_conflict", { expectedAuthVersion: 2 }],
    ["auth_expired", { now: EXPIRES_AT }],
    ["reservation_not_confirmed", { reservation: makeReservation({ status: "CANCELLED" }) }],
    [
      "reservation_version_conflict",
      { expectedReservationUpdatedAt: new Date("2026-07-10T11:59:59.000Z") },
    ],
    ["excluded_deposit", { reservation: makeReservation({ hasDeposit: true }) }],
    ["excluded_experience", { reservation: makeReservation({ experience: { id: "gh-1" } }) }],
    ["excluded_linked_group", { reservation: makeReservation({ eventId: "evt-1" }) }],
    ["excluded_linked_group", { reservation: makeReservation({ combinationId: "combo-1" }) }],
    [
      "excluded_table_requirement",
      { reservation: makeReservation({ preferredSectionId: "sec-1" }) },
    ],
    [
      "excluded_table_requirement",
      { reservation: makeReservation({ seatingPreference: "patio" }) },
    ],
    ["excluded_override", { reservation: makeReservation({ overrideReason: "VIP" }) }],
    [
      "excluded_table_requirement",
      { originalTable: makeTable({ id: "table-orig", features: ["booth"] }) },
    ],
    [
      "target_table_ineligible",
      { targetTable: makeTable({ id: "table-target", upgradeFeeCents: 1500 }) },
    ],
    [
      "party_does_not_fit",
      { targetTable: makeTable({ id: "table-target", capacity: 2, maxCovers: 2 }) },
    ],
    [
      "modification_cutoff",
      {
        venue: makeVenue({
          settings: { guestModificationCutoffHours: 10 } as VenueSettings,
        }),
      },
    ],
    ["duration_policy_exceeded", { requiredDurationMinutes: 120 }],
    ["invalid_local_time", { authorization: makeAuth({ targetLocalTime: "19:00" }) }],
  ])("rejects %s", (reason, patch) => {
    expect(checkTimeUpgradeCommitTerms({ ...baseInput(), ...patch })).toEqual({
      ok: false,
      reason,
    });
  });
});

describe("evaluateTimeUpgradeOpening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
      snapshotV2: { timezone: "America/New_York", reservations: [], holds: [] },
    } as never);
    vi.mocked(turnMinutesAtV2).mockReturnValue(90);
    mockTx.reservationEvent.create.mockResolvedValue({ id: "ev-1" });
    mockTx.reservation.updateMany.mockResolvedValue({ count: 1 });
    mockTx.reservationTimeUpgradeAuthorization.updateMany.mockResolvedValue({ count: 1 });
    mockTx.reservationTimeUpgradeNotification.create.mockResolvedValue({ id: "notif-1" });
    mockTx.reservationTimeUpgradeOpeningEvent.create.mockResolvedValue({ id: "oe-1" });
  });

  it("is completely inert when venue timeUpgradeMode is DISABLED", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "DISABLED",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);

    const res = await evaluateTimeUpgradeOpening(makeOpening());

    expect(res).toEqual({ outcome: "disabled", moved: false, observed: false });
    expect(prisma.reservationTimeUpgradeAuthorization.findMany).not.toHaveBeenCalled();
    expect(prisma.reservationTimeUpgradeOpeningEvent.findUnique).not.toHaveBeenCalled();
    expect(mockTx.reservationTimeUpgradeOpeningEvent.create).not.toHaveBeenCalled();
    expect(bookSlot).not.toHaveBeenCalled();
  });

  it("blocks recursive upgrade evaluations immediately", async () => {
    const res = await evaluateTimeUpgradeOpening(makeOpening({ originIsTimeUpgrade: true }));
    expect(res).toEqual({
      outcome: "skipped_recursion",
      moved: false,
      observed: false,
      reason: "recursive_upgrade_blocked",
    });
    expect(prisma.venue.findUnique).not.toHaveBeenCalled();
  });

  it("returns duplicate without running availability or bookSlot for seen eventKey", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue({
      id: "oe-existing",
    } as never);

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res).toEqual({
      outcome: "duplicate",
      moved: false,
      observed: false,
      reason: "duplicate_event_key",
    });
    expect(prisma.reservationTimeUpgradeAuthorization.findMany).not.toHaveBeenCalled();
    expect(bookSlot).not.toHaveBeenCalled();
  });

  it("records STALE when source hold is still active", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservationHold.findFirst.mockResolvedValue({ id: "hold-1" });

    const res = await evaluateTimeUpgradeOpening(
      makeOpening({
        source: "hold_expiry",
        sourceHoldId: "hold-1",
        sourceReservationId: null,
      })
    );
    expect(res).toEqual({
      outcome: "stale",
      moved: false,
      observed: false,
      reason: "source_hold_still_active",
    });
    expect(mockTx.reservationTimeUpgradeOpeningEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          outcome: "STALE",
          reason: "source_hold_still_active",
        }),
      })
    );
    expect(bookSlot).not.toHaveBeenCalled();
  });

  it("evaluates read-only in OBSERVATION mode without mutating reservation, auth, or notifications", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "OBSERVATION",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      makeCandidateDbRow(),
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
      snapshot: { timezone: "America/New_York", reservations: [], holds: [] },
      venueSettings: null,
      unconfigured: false,
    } as never);
    vi.mocked(runPipeline).mockReturnValue({ outcome: "available", steps: [] } as never);

    const res = await evaluateTimeUpgradeOpening(makeOpening());

    expect(res).toEqual({
      outcome: "observed_match",
      moved: false,
      observed: true,
      matchedAuthorizationId: "auth-1",
      matchedReservationId: "res-1",
      targetTableId: "table-target",
    });
    expect(bookSlot).not.toHaveBeenCalled();
    expect(mockTx.reservation.updateMany).not.toHaveBeenCalled();
    expect(mockTx.reservationTimeUpgradeAuthorization.updateMany).not.toHaveBeenCalled();
    expect(mockTx.reservationEvent.create).not.toHaveBeenCalled();
    expect(mockTx.reservationTimeUpgradeNotification.create).not.toHaveBeenCalled();
    expect(mockTx.reservationTimeUpgradeOpeningEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mode: "OBSERVATION",
          outcome: "OBSERVED_MATCH",
          matchedAuthorizationId: "auth-1",
          matchedReservationId: "res-1",
        }),
      })
    );
  });

  it.each([
    ["OBSERVATION", 90, "observed_match"],
    ["OBSERVATION", 120, "observed_no_match"],
    ["ACTIVE", 90, "moved"],
    ["ACTIVE", 120, "no_match"],
  ] as const)(
    "in %s mode, judges a 90-minute booking by its service's %i-minute turn, not the venue's (#14745)",
    async (timeUpgradeMode, serviceTurn, outcome) => {
      const row = makeCandidateDbRow();
      const venue = {
        id: VENUE_ID,
        timeUpgradeMode,
        hostEmergencyClose: false,
        ianaTimezone: "America/New_York",
        settings: { durationRules: [{ minPartySize: 1, maxPartySize: 8, durationMinutes: 240 }] },
      };
      const snapshotV2 = { timezone: "America/New_York", reservations: [], holds: [] };
      vi.mocked(prisma.venue.findUnique).mockResolvedValue(venue as never);
      vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
      mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
      vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
        row,
      ] as never);
      vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
      setupHappyGuardMocks(row);
      mockTx.venue.findUnique.mockResolvedValue(venue);
      vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
        snapshotV2,
        venueSettings: null,
        unconfigured: false,
      } as never);
      vi.mocked(turnMinutesAtV2).mockReturnValue(serviceTurn);
      vi.mocked(bookSlot).mockImplementation(async (intent) => {
        const guardConflict = await intent.guard?.(mockTx as never);
        if (guardConflict) return { ok: false, conflict: guardConflict };
        return { ok: true, value: await intent.write(mockTx as never, {}) };
      });

      const res = await evaluateTimeUpgradeOpening(makeOpening());

      expect(res.outcome).toBe(outcome);
      expect(turnMinutesAtV2).toHaveBeenCalledWith(snapshotV2, TARGET_START, 4);
      if (timeUpgradeMode === "ACTIVE") {
        // The day before too: a service open past midnight owns the early hours.
        expect(loadAvailabilitySnapshot).toHaveBeenLastCalledWith(
          VENUE_ID,
          "2026-07-09",
          "2026-07-10",
          expect.any(Date),
          { db: mockTx }
        );
      }
    }
  );

  it("commits move, event, auth consumption, notification intent, and opening event together via bookSlot", async () => {
    const row = makeCandidateDbRow();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);

    setupHappyGuardMocks(row);

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());

    expect(res).toEqual({
      outcome: "moved",
      moved: true,
      observed: false,
      matchedAuthorizationId: "auth-1",
      matchedReservationId: "res-1",
      matchedNotificationId: "notif-1",
      targetTableId: "table-target",
    });

    // Gate must NOT pass override, movingFrom, or ignoreBuffer.
    expect(bookSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        tableId: "table-target",
        venueId: VENUE_ID,
        excludeReservationId: "res-1",
        checkHoldConflict: true,
        gate: { channel: "online", bookingWindow: { member: false } },
      })
    );

    // Reservation CAS updates ONLY slot columns (preserves identity, guest, deposit state).
    expect(mockTx.reservation.updateMany).toHaveBeenCalledWith({
      where: {
        id: "res-1",
        venueId: VENUE_ID,
        status: "CONFIRMED",
        updatedAt: UPDATED_AT,
        startTime: ORIG_START,
        endTime: ORIG_END,
        partySize: 4,
        tableId: "table-orig",
      },
      data: {
        startTime: TARGET_START,
        endTime: TARGET_END,
        tableId: "table-target",
      },
    });

    // Authorization consumed atomically with version CAS.
    expect(mockTx.reservationTimeUpgradeAuthorization.updateMany).toHaveBeenCalledWith({
      where: {
        id: "auth-1",
        venueId: VENUE_ID,
        reservationId: "res-1",
        status: "ACTIVE",
        version: 1,
        expiresAt: { gt: NOW },
      },
      data: {
        status: "CONSUMED",
        consumedAt: NOW,
        version: { increment: 1 },
      },
    });

    // Move event uses time-upgrade system actor.
    expect(mockTx.reservationEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reservationId: "res-1",
          venueId: VENUE_ID,
          kind: "moved",
          actorType: TIME_UPGRADE_SYSTEM_ACTOR.type,
          actorId: TIME_UPGRADE_SYSTEM_ACTOR.id,
        }),
      })
    );

    // Durable notification intent stores scheduling snapshot only (no guest PII).
    const notifCall = mockTx.reservationTimeUpgradeNotification.create.mock.calls[0]?.[0];
    expect(notifCall.data).toMatchObject({
      venueId: VENUE_ID,
      reservationId: "res-1",
      authorizationId: "auth-1",
      openingEventKey: "cancel:res-cancelled",
      kind: TIME_UPGRADE_NOTIFICATION_KIND,
      status: "PENDING",
      idempotencyKey: "time-upgrade-moved:auth-1",
    });
    expect(Object.keys(notifCall.data.payload)).not.toEqual(
      expect.arrayContaining(["guestName", "guestEmail", "guestPhone", "guestId", "notes"])
    );

    // Opening event recorded as MATCHED_MOVED.
    expect(mockTx.reservationTimeUpgradeOpeningEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mode: "ACTIVE",
          outcome: "MATCHED_MOVED",
          matchedAuthorizationId: "auth-1",
          matchedReservationId: "res-1",
        }),
      })
    );
  });

  it("moves the guest at a venue that lets Hosts close in an emergency (#14511)", async () => {
    const row = makeCandidateDbRow();
    const venue = {
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: true,
      ianaTimezone: "America/New_York",
      settings: null,
    };
    vi.mocked(prisma.venue.findUnique).mockResolvedValue(venue as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);
    mockTx.venue.findUnique.mockResolvedValue(venue);
    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());

    expect(res).toMatchObject({ outcome: "moved", moved: true });
  });

  it("stops immediately if venue switches to DISABLED before commit lock", async () => {
    const row1 = makeCandidateDbRow({ authId: "auth-1", resId: "res-1" });
    const row2 = makeCandidateDbRow({
      authId: "auth-2",
      resId: "res-2",
      authorizedAt: new Date("2026-07-10T14:30:00.000Z"),
    });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row1,
      row2,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row1, { timeUpgradeMode: "DISABLED" });

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      return { ok: false, conflict: guardConflict! };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res).toEqual({
      outcome: "paused",
      moved: false,
      observed: false,
      reason: "venue_paused",
    });
    expect(bookSlot).toHaveBeenCalledTimes(1);
  });

  it("expires past-cutoff authorization and falls through to the next eligible candidate", async () => {
    const expiredRow = makeCandidateDbRow({
      authId: "auth-expired",
      resId: "res-1",
      authorizedAt: new Date("2026-07-10T13:00:00.000Z"),
      expiresAt: new Date("2026-07-10T15:59:00.000Z"),
    });
    const validRow = makeCandidateDbRow({
      authId: "auth-valid",
      resId: "res-2",
      authorizedAt: new Date("2026-07-10T14:00:00.000Z"),
      expiresAt: EXPIRES_AT,
    });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      validRow,
      expiredRow,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);

    mockTx.venue.findUnique.mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    });
    mockTx.reservationTimeUpgradeOpeningEvent.findUnique.mockResolvedValue(null);
    mockTx.reservationHold.findFirst.mockResolvedValue(null);

    let attempt = 0;
    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      mockTx.$queryRaw.mockReset();
      if (attempt === 0) {
        setupHappyGuardMocks(expiredRow);
        attempt += 1;
      } else {
        setupHappyGuardMocks(validRow);
      }
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res).toEqual({
      outcome: "moved",
      moved: true,
      observed: false,
      matchedAuthorizationId: "auth-valid",
      matchedReservationId: "res-2",
      matchedNotificationId: "notif-1",
      targetTableId: "table-target",
    });
    expect(mockTx.reservationTimeUpgradeAuthorization.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "auth-expired",
          status: "ACTIVE",
          expiresAt: { lte: NOW },
        }),
        data: expect.objectContaining({ status: "EXPIRED", expiredReason: "cutoff" }),
      })
    );
  });

  it("returns duplicate cleanly when concurrent commit hits P2002 on opening event", async () => {
    const row = makeCandidateDbRow();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);
    mockTx.reservationTimeUpgradeOpeningEvent.create.mockRejectedValueOnce({
      code: "P2002",
      meta: { target: ["venue_id", "event_key"] },
    });

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res).toEqual({
      outcome: "duplicate",
      moved: false,
      observed: false,
      reason: "duplicate_event_key",
    });
  });

  it("rethrows unexpected P2002 errors not targeting opening events", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = makeCandidateDbRow();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);
    mockTx.reservationTimeUpgradeNotification.create.mockRejectedValueOnce({
      code: "P2002",
      meta: { target: ["authorization_id"] },
    });

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    await expect(evaluateTimeUpgradeOpening(makeOpening())).rejects.toMatchObject({
      code: "P2002",
      meta: { target: ["authorization_id"] },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("time_upgrade_attempt_rolled_back"));
    warn.mockRestore();
  });

  it("locks original table FOR SHARE before reservations and authorizations to prevent 40P01 deadlocks", async () => {
    const row = makeCandidateDbRow();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res.outcome).toBe("moved");

    const queries = mockTx.$queryRaw.mock.calls.map((call) =>
      (call[0] as TemplateStringsArray).join("?")
    );
    const origTableLockIdx = queries.findIndex(
      (q) => q.includes('FROM "tables"') && q.includes("FOR SHARE")
    );
    const resLockIdx = queries.findIndex(
      (q) => q.includes('FROM "reservations"') && q.includes("FOR UPDATE")
    );
    const authLockIdx = queries.findIndex(
      (q) =>
        q.includes('FROM "reservation_time_upgrade_authorizations"') && q.includes("FOR UPDATE")
    );
    expect(origTableLockIdx).toBe(0);
    expect(resLockIdx).toBeGreaterThan(origTableLockIdx);
    expect(authLockIdx).toBeGreaterThan(resLockIdx);
  });

  it("aborts cleanly if the reservation moved to another table before acquiring row lock", async () => {
    const row = makeCandidateDbRow({ tableId: "table-orig" });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);

    mockTx.venue.findUnique.mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    });
    mockTx.reservationTimeUpgradeOpeningEvent.findUnique.mockResolvedValue(null);
    mockTx.reservationHold.findFirst.mockResolvedValue(null);
    mockTx.$queryRaw
      .mockResolvedValueOnce([row.reservation.table])
      .mockResolvedValueOnce([makeTable({ id: "table-target" })])
      .mockResolvedValueOnce([
        {
          ...row.reservation,
          tableId: "table-other",
        },
      ]);

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const res = await evaluateTimeUpgradeOpening(makeOpening());
    expect(res).toEqual({
      outcome: "no_match",
      moved: false,
      observed: false,
      reason: "no_eligible_candidate",
    });
    expect(mockTx.reservation.updateMany).not.toHaveBeenCalled();
    expect(mockTx.reservationTimeUpgradeAuthorization.updateMany).not.toHaveBeenCalled();
  });

  it("propagates notification write failure so the enclosing transaction rolls back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = makeCandidateDbRow();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);
    mockTx.reservationTimeUpgradeNotification.create.mockRejectedValueOnce(
      new Error("notification outbox write failed")
    );

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    await expect(evaluateTimeUpgradeOpening(makeOpening())).rejects.toThrow(
      "notification outbox write failed"
    );
    expect(mockTx.reservationTimeUpgradeOpeningEvent.create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("time_upgrade_attempt_rolled_back"));
    warn.mockRestore();
  });

  it("triggers onVacatedSlot post-commit with the vacated original slot and ignores backfill errors (#13626)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = makeCandidateDbRow({ tableId: "table-orig" });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: VENUE_ID,
      timeUpgradeMode: "ACTIVE",
      hostEmergencyClose: false,
      ianaTimezone: "America/New_York",
      settings: null,
    } as never);
    vi.mocked(prisma.reservationTimeUpgradeOpeningEvent.findUnique).mockResolvedValue(null);
    mockTx.reservation.findFirst.mockResolvedValue({ status: "CANCELLED" });
    vi.mocked(prisma.reservationTimeUpgradeAuthorization.findMany).mockResolvedValue([
      row,
    ] as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue([makeTable()] as never);
    setupHappyGuardMocks(row);

    vi.mocked(bookSlot).mockImplementation(async (intent) => {
      const guardConflict = await intent.guard?.(mockTx as never);
      if (guardConflict) return { ok: false, conflict: guardConflict };
      const value = await intent.write(mockTx as never, {});
      return { ok: true, value };
    });

    const onVacatedSlot = vi.fn().mockRejectedValueOnce(new Error("slot alert boom"));
    const res = await evaluateTimeUpgradeOpening(makeOpening({ onVacatedSlot }));

    expect(res.outcome).toBe("moved");
    expect(onVacatedSlot).toHaveBeenCalledWith({
      venueId: VENUE_ID,
      date: SERVICE_DATE,
      startTime: ORIG_START.toISOString(),
      tableId: "table-orig",
      partySize: 4,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("slot-alert backfill for upgrade-vacated slot failed")
    );
    warn.mockRestore();
  });
});
