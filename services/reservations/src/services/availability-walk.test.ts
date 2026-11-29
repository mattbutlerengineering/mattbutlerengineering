import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("./availability-snapshot.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadAvailabilitySnapshot: vi.fn(),
}));

import type { BookingSnapshot } from "@mbe/availability";
import { REASON_CODES } from "@mbe/availability";
import { WALK_REASON_CODES, WalkResultSchema, type WalkQuery } from "@mbe/types";
import { walkAvailabilityRequest } from "./availability-walk.js";
import { VenueNotFoundError, loadAvailabilitySnapshot } from "./availability-snapshot.js";

const DATE = "2026-11-06"; // Friday, PST (UTC-8)
const NOW = new Date("2026-11-06T23:30:00Z"); // 3:30 PM PST
const at = (hhmm: string) => new Date(`${DATE}T${hhmm}:00-08:00`);

const snapshot: BookingSnapshot = {
  timezone: "America/Los_Angeles",
  config: {
    schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    scheduleServices: [
      {
        id: "dinner",
        scheduleId: "regular",
        venueServiceId: "vs-dinner",
        opensAt: 1020, // 17:00
        lastSeatingAt: 1080, // 18:00
        closesAt: 1200, // 20:00
        seating: { version: 1, interval: 30 },
        bookingTypes: ["online", "phone"],
        weekdays: [],
        dayHours: { version: 1, sets: [] },
      },
    ],
    assignments: [
      { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
    ],
    dateRules: [],
  },
  tables: [
    {
      id: "t-2",
      name: "2-top",
      capacity: 2,
      minCovers: 1,
      maxCovers: 2,
      isActive: true,
      priority: 1,
    },
    {
      id: "t-4",
      name: "4-top",
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      isActive: true,
      priority: 2,
    },
  ],
  reservations: [
    { id: "r", tableId: "t-4", startTime: at("17:30"), endTime: at("19:00"), partySize: 4 },
  ],
  holds: [],
  settings: null,
};

function stubLoader(overrides: Partial<BookingSnapshot> = {}) {
  vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
    snapshot: { ...snapshot, ...overrides },
    version: 1,
    warnings: [],
    source: "rows",
    unconfigured: false,
    venueSettings: { minAdvanceBooking: 2, maxAdvanceBooking: 30 },
  } as never);
}

const query = (overrides: Partial<WalkQuery> = {}): WalkQuery => ({
  date: DATE,
  time: "18:00",
  partySize: 2,
  channel: "online",
  ...overrides,
});

async function walk(overrides: Partial<WalkQuery> = {}) {
  const outcome = await walkAvailabilityRequest("venue-1", query(overrides), NOW);
  if (outcome.kind !== "ok") throw new Error(`expected a walk, got ${outcome.kind}`);
  return WalkResultSchema.parse(outcome.result);
}

describe("walkAvailabilityRequest", () => {
  beforeEach(() => stubLoader());
  afterEach(() => vi.resetAllMocks());

  it("lists the same reason codes as the pipeline", () => {
    expect([...WALK_REASON_CODES]).toEqual([...REASON_CODES]);
  });

  it("walks an open online seating through all eight gates", async () => {
    const result = await walk();
    expect(result).toMatchObject({
      outcome: "available",
      softLimits: [],
      serviceDate: DATE,
      minute: 1080,
      venueServiceId: "vs-dinner",
      request: { date: DATE, time: "18:00", partySize: 2, channel: "online" },
    });
    // No guest facts are supplied, so gate 7 is skipped, not passed.
    expect(result.steps.map((s) => s.status)).toEqual([
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
      "skipped",
      "pass",
    ]);
  });

  it("stops an online guest inside the lead time at gate 2, with too_soon", async () => {
    const result = await walk({ time: "17:00" });
    expect(result).toMatchObject({ outcome: "unavailable", code: "too_soon", stoppedAt: 2 });
    expect(result.steps[2]?.status).toBe("not_reached");
  });

  it("skips the booking window and the seating grid for the phone channel (ADR-038)", async () => {
    const result = await walk({ time: "17:10", channel: "phone" });
    expect(result.outcome).toBe("available");
    expect(result.steps[1]).toMatchObject({
      gate: "booking_window",
      status: "skipped",
      skipped: "phone_channel",
    });
    expect(result.steps[4]?.facts).toMatchObject({ gridChecked: false });
  });

  it("holds an online guest to the seating grid", async () => {
    expect(await walk({ time: "17:40" })).toMatchObject({
      outcome: "unavailable",
      code: "outside_service",
    });
  });

  it("refuses an online guest after the last seating, and asks staff for an override", async () => {
    expect(await walk({ time: "19:00" })).toMatchObject({
      outcome: "unavailable",
      code: "after_last_seating",
    });
    expect(await walk({ time: "19:00", channel: "phone" })).toMatchObject({
      outcome: "needs_override",
      code: "after_last_seating",
      softLimits: ["after_last_seating"],
    });
  });

  it("refuses a time outside every service on the phone channel as outside_service", async () => {
    expect(await walk({ time: "10:00", channel: "phone" })).toMatchObject({
      outcome: "unavailable",
      code: "outside_service",
    });
  });

  it("reports no_table when every suitable table is taken", async () => {
    expect(await walk({ partySize: 4 })).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
  });

  it("applies no booking window to a past date", async () => {
    const outcome = await walkAvailabilityRequest("venue-1", query({ date: "2026-11-01" }), NOW);
    if (outcome.kind !== "ok") throw new Error(outcome.kind);
    expect(outcome.result.steps[1]).toMatchObject({ status: "skipped", skipped: "not_supplied" });
  });

  it("answers venue_not_found for an unknown venue", async () => {
    vi.mocked(loadAvailabilitySnapshot).mockRejectedValueOnce(new VenueNotFoundError("nope"));
    expect(await walkAvailabilityRequest("nope", query(), NOW)).toEqual({
      kind: "venue_not_found",
    });
  });

  it("answers nonexistent_time for a time the venue clock skips (DST gap)", async () => {
    const outcome = await walkAvailabilityRequest(
      "venue-1",
      query({ date: "2027-03-14", time: "02:30" }),
      NOW
    );
    expect(outcome).toEqual({ kind: "nonexistent_time" });
  });
});
