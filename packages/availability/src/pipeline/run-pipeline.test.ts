import type { AvailabilityConfig, DateRule } from "@mbe/types";
import { describe, expect, it } from "vitest";
import type { BookingSnapshot, EngineTable } from "../slots.js";
import { GATES, REASON_CODES } from "./reason-codes.js";
import { createPipeline, runPipeline } from "./run-pipeline.js";

const TZ = "America/Los_Angeles";
const DATE = "2026-11-06"; // Friday, PST (UTC−8)
const NOW = new Date("2026-11-06T12:00:00Z");

const TABLES: EngineTable[] = [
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
];

const CONFIG: AvailabilityConfig = {
  schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [
    { id: "vs-dinner", name: "Dinner", position: 0 },
    { id: "vs-late", name: "Late", position: 1 },
  ],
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
    {
      id: "late",
      scheduleId: "regular",
      venueServiceId: "vs-late",
      opensAt: 1380, // 23:00
      lastSeatingAt: 1470,
      closesAt: 1560,
      seating: { version: 1, fixed: [1380, 1470] },
      bookingTypes: ["phone"],
      weekdays: [],
      dayHours: { version: 1, sets: [] },
    },
  ],
  assignments: [
    { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
  ],
  dateRules: [],
};

const snapshot = (overrides: Partial<BookingSnapshot> = {}): BookingSnapshot => ({
  timezone: TZ,
  config: CONFIG,
  tables: TABLES,
  reservations: [],
  holds: [],
  settings: null,
  ...overrides,
});

const withRules = (...dateRules: DateRule[]) => snapshot({ config: { ...CONFIG, dateRules } });

/** Instant of a venue-local wall time on DATE (PST). */
const at = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00-08:00`);

const online = (hhmm: string, partySize = 2) => ({
  start: at(hhmm),
  partySize,
  channel: "online" as const,
});
const phone = (hhmm: string, partySize = 2) => ({
  start: at(hhmm),
  partySize,
  channel: "phone" as const,
});

const statuses = (result: ReturnType<typeof runPipeline>) => result.steps.map((s) => s.status);

describe("runPipeline", () => {
  it("names eight gates in diagram order and fourteen reason codes", () => {
    expect(GATES).toEqual([
      "venue_gate",
      "booking_window",
      "resolve_day",
      "service_filter",
      "seating_times",
      "blocks",
      "guest_access",
      "capacity",
    ]);
    expect(REASON_CODES).toHaveLength(14);
  });

  it("is available for a listed time, with one step per gate in order", () => {
    const result = runPipeline(snapshot(), online("17:30"), NOW);
    expect(result.outcome).toBe("available");
    expect(result.code).toBeUndefined();
    expect(result.steps.map((s) => s.gate)).toEqual([...GATES]);
    expect(result.steps.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // No window or guest facts were supplied, so those two gates are skipped, not passed.
    expect(statuses(result)).toEqual([
      "pass",
      "skipped",
      "pass",
      "pass",
      "pass",
      "pass",
      "skipped",
      "pass",
    ]);
  });

  it("stops at gate 1 with booking_off when the channel is paused for the day", () => {
    const paused = withRules({
      id: "p",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: DATE,
    });
    const result = runPipeline(paused, online("17:30"), NOW);
    expect(result).toMatchObject({ outcome: "unavailable", code: "booking_off", stoppedAt: 1 });
    expect(statuses(result).slice(1)).toEqual(Array(7).fill("not_reached"));
    expect(runPipeline(paused, phone("17:30"), NOW).outcome).toBe("available");
  });

  describe("gate 2, booking window", () => {
    const window = { earliest: at("17:15"), latestLocalDate: "2026-11-06" };

    it("stops a guest before the earliest instant with too_soon", () => {
      expect(runPipeline(snapshot(), online("17:00"), NOW, { window })).toMatchObject({
        outcome: "unavailable",
        code: "too_soon",
        stoppedAt: 2,
      });
    });

    it("stops a guest after the latest date with too_far", () => {
      const early = { earliest: at("10:00"), latestLocalDate: "2026-11-05" };
      expect(runPipeline(snapshot(), online("17:30"), NOW, { window: early })).toMatchObject({
        outcome: "unavailable",
        code: "too_far",
        stoppedAt: 2,
      });
    });

    it("is skipped for the phone channel (ADR-038)", () => {
      const result = runPipeline(snapshot(), phone("17:00"), NOW, { window });
      expect(result.outcome).toBe("available");
      expect(result.steps[1]).toMatchObject({ status: "skipped", skipped: "phone_channel" });
    });
  });

  it("stops at gate 3 with closed on a whole-day closure", () => {
    const closed = withRules({ id: "c", kind: "closure", targetKind: "venue", startsOn: DATE });
    expect(runPipeline(closed, phone("17:30"), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "closed",
      stoppedAt: 3,
    });
  });

  it("stops at gate 4 with channel_not_offered when the service does not take the channel", () => {
    expect(runPipeline(snapshot(), online("23:00"), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "channel_not_offered",
      stoppedAt: 4,
    });
  });

  describe("gate 5, seating times", () => {
    it("stops with outside_service when no service covers the time", () => {
      expect(runPipeline(snapshot(), online("15:00"), NOW)).toMatchObject({
        outcome: "unavailable",
        code: "outside_service",
        stoppedAt: 5,
      });
    });

    it("stops an online guest off the seating grid, but not staff (ADR-038)", () => {
      expect(runPipeline(snapshot(), online("17:10"), NOW)).toMatchObject({
        outcome: "unavailable",
        code: "outside_service",
        stoppedAt: 5,
      });
      const staff = runPipeline(snapshot(), phone("17:10"), NOW);
      expect(staff.outcome).toBe("available");
      expect(staff.steps[4]?.facts).toMatchObject({ gridChecked: false });
    });

    it("refuses an online guest past last seating with its own code", () => {
      expect(runPipeline(snapshot(), online("19:00"), NOW)).toMatchObject({
        outcome: "unavailable",
        code: "after_last_seating",
      });
    });
  });

  it("stops at gate 6 with blocked inside a closure window", () => {
    const band = withRules({
      id: "b",
      kind: "closure",
      targetKind: "venue",
      startsOn: DATE,
      window: { version: 1, from: 1050, to: 1080 },
    });
    const result = runPipeline(band, online("17:30"), NOW);
    expect(result).toMatchObject({ outcome: "unavailable", code: "blocked", stoppedAt: 6 });
    expect(result.steps[5]?.facts).toMatchObject({ ruleId: "b", targetKind: "venue" });
    expect(runPipeline(band, online("17:00"), NOW).outcome).toBe("available");
  });

  describe("gate 7, guest access", () => {
    it("stops with members_only when the audience is not allowed", () => {
      const guest = { audienceAllowed: false, underCap: true };
      expect(runPipeline(snapshot(), online("17:30"), NOW, { guest })).toMatchObject({
        outcome: "unavailable",
        code: "members_only",
        stoppedAt: 7,
      });
    });

    it("stops with guest_cap when the guest is at the booking cap", () => {
      const guest = { audienceAllowed: true, underCap: false };
      expect(runPipeline(snapshot(), online("17:30"), NOW, { guest })).toMatchObject({
        outcome: "unavailable",
        code: "guest_cap",
        stoppedAt: 7,
      });
    });
  });

  describe("gate 8, capacity", () => {
    const full = snapshot({
      reservations: TABLES.map((t) => ({
        id: `r-${t.id}`,
        tableId: t.id,
        startTime: at("17:00"),
        endTime: at("19:00"),
        partySize: 2,
      })),
    });

    it("stops with no_table when no suitable table is free", () => {
      const result = runPipeline(full, online("17:30"), NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "no_table", stoppedAt: 8 });
      expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
    });

    it("keeps the table issue for a named table that is blocked", () => {
      const blocked = withRules({
        id: "t",
        kind: "closure",
        targetKind: "tables",
        tableIds: ["t-4"],
        startsOn: DATE,
      });
      const result = runPipeline(blocked, { ...phone("17:00"), tableId: "t-4" }, NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "no_table" });
      expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "table_blocked" });
    });

    it("refuses an online guest with pacing when the window is full", () => {
      const paced = snapshot({
        settings: { pacingRules: [{ maxCoversPerSlot: 4 }] },
        reservations: [
          { id: "r", tableId: "t-2", startTime: at("17:00"), endTime: at("18:15"), partySize: 2 },
        ],
      });
      const result = runPipeline(paced, online("17:00", 3), NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "pacing", stoppedAt: 8 });
      expect(result.steps[7]?.facts).toMatchObject({ pacingLimit: 4, pacingCovers: 2 });
    });
  });

  describe("soft limits (ADR-039)", () => {
    const strict = snapshot({
      settings: { pacingRules: [{ maxCoversPerSlot: 1 }], maxPartySize: 1 },
    });

    it("needs an override on the phone channel, reporting the first soft limit hit", () => {
      const result = runPipeline(strict, phone("19:00"), NOW);
      expect(result.outcome).toBe("needs_override");
      // Gate order: party size (4), last seating (5), pacing (8).
      expect(result.softLimits).toEqual(["party_size", "after_last_seating", "pacing"]);
      expect(result.code).toBe("party_size");
      expect(statuses(result)).toEqual([
        "pass",
        "skipped",
        "pass",
        "soft",
        "soft",
        "pass",
        "skipped",
        "soft",
      ]);
    });

    it("is available with a staff reason, and records what was overridden", () => {
      const result = runPipeline(
        strict,
        { ...phone("19:00"), override: { reason: "Regular" } },
        NOW
      );
      expect(result.outcome).toBe("available");
      expect(result.overridden).toEqual(["party_size", "after_last_seating", "pacing"]);
    });

    it("treats a blank reason as no reason", () => {
      const result = runPipeline(strict, { ...phone("19:00"), override: { reason: "  " } }, NOW);
      expect(result.outcome).toBe("needs_override");
    });

    it("never lets an override past a hard stop", () => {
      const closed = withRules({ id: "c", kind: "closure", targetKind: "venue", startsOn: DATE });
      const result = runPipeline(closed, { ...phone("17:30"), override: { reason: "VIP" } }, NOW);
      expect(result.outcome).toBe("unavailable");
    });

    it("is a refusal for an online guest, with the soft limit's code", () => {
      expect(runPipeline(strict, online("17:00"), NOW)).toMatchObject({
        outcome: "unavailable",
        code: "party_size",
      });
    });
  });

  it("judges a past-midnight time against the previous service day", () => {
    const result = runPipeline(
      snapshot(),
      { start: at("00:30", "2026-11-07"), partySize: 2, channel: "phone" },
      NOW
    );
    expect(result).toMatchObject({ outcome: "available", serviceDate: DATE });
  });

  describe("an online guest past last seating (ADR-039: the soft limit is a hard stop)", () => {
    const refused = { outcome: "unavailable", code: "after_last_seating", stoppedAt: 5 };

    it("keeps the code when every table is taken", () => {
      const full = snapshot({
        reservations: TABLES.map((t) => ({
          id: `r-${t.id}`,
          tableId: t.id,
          startTime: at("18:00"),
          endTime: at("20:00"),
          partySize: 2,
        })),
      });
      const result = runPipeline(full, online("18:30"), NOW);
      expect(result).toMatchObject(refused);
      expect(statuses(result).slice(4)).toEqual([
        "stop",
        "not_reached",
        "not_reached",
        "not_reached",
      ]);
    });

    it("keeps the code when the party is over maxPartySize, noted at gate 4", () => {
      const limited = snapshot({ settings: { maxPartySize: 1 } });
      expect(runPipeline(limited, online("18:30"), NOW)).toMatchObject({
        ...refused,
        softLimits: ["party_size"],
      });
    });

    it("reports it before a block, since seating times run first (ADR-037)", () => {
      const band = withRules({
        id: "b",
        kind: "closure",
        targetKind: "venue",
        startsOn: DATE,
        window: { version: 1, from: 1110, to: 1140 },
      });
      expect(runPipeline(band, online("18:30"), NOW)).toMatchObject(refused);
    });

    it("stays soft for staff: noted, and the run goes on to capacity", () => {
      const result = runPipeline(snapshot(), phone("18:30"), NOW);
      expect(result).toMatchObject({ outcome: "needs_override", code: "after_last_seating" });
      expect(statuses(result)[4]).toBe("soft");
      expect(statuses(result)[7]).toBe("pass");
    });
  });

  describe("kept bookings and table issues", () => {
    const closedDay = withRules({ id: "c", kind: "closure", targetKind: "venue", startsOn: DATE });

    it("moves a booking kept through a closure within its service date (keep_notify)", () => {
      const request = { ...phone("18:00"), movingFrom: at("17:30") };
      expect(runPipeline(closedDay, request, NOW).outcome).toBe("available");
      // Without movingFrom the closure still refuses.
      expect(runPipeline(closedDay, phone("18:00"), NOW).outcome).toBe("unavailable");
    });

    it("keeps table blocks in force for a kept booking", () => {
      const blocked = withRules(
        { id: "c", kind: "closure", targetKind: "venue", startsOn: DATE },
        { id: "t", kind: "closure", targetKind: "tables", tableIds: ["t-4"], startsOn: DATE }
      );
      const request = { ...phone("18:00"), movingFrom: at("17:30"), tableId: "t-4" };
      const result = runPipeline(blocked, request, NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "no_table", stoppedAt: 8 });
      expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "table_blocked" });
    });

    it("names the table problem for a table that is too small, not a clash", () => {
      const request = { ...phone("17:00", 3), tableId: "t-2" };
      const result = runPipeline(snapshot(), request, NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "no_table" });
      expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "table_unavailable" });
    });

    it("createPipeline caches per-day resolutions while returning results identical to runPipeline", () => {
      const cached = createPipeline(closedDay);
      for (const time of ["17:00", "18:30", "19:00", "15:00"]) {
        const req = phone(time);
        expect(cached(req, NOW)).toEqual(runPipeline(closedDay, req, NOW));
      }
    });
  });

  it("gives an online guest past last seating the soft code, as a refusal and not an override", () => {
    expect(runPipeline(snapshot(), online("19:00"), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "after_last_seating",
    });
  });

  describe("per-service partyRange (#12842)", () => {
    const withPartyRange = (partyRange: { min?: number; max?: number }, venueMax?: number) =>
      snapshot({
        settings: venueMax !== undefined ? { maxPartySize: venueMax } : null,
        config: {
          ...CONFIG,
          scheduleServices: [
            {
              ...CONFIG.scheduleServices[0]!,
              rules: { version: 1, partyRange },
            },
            CONFIG.scheduleServices[1]!,
          ],
        },
      });

    it("tightens venue maxPartySize (stops online / soft-limits phone at Gate 4)", () => {
      const snap = withPartyRange({ max: 2 }, 8);

      const onlineOver = runPipeline(snap, online("17:30", 3), NOW);
      expect(onlineOver).toMatchObject({
        outcome: "unavailable",
        code: "party_size",
        stoppedAt: 4,
      });
      expect(onlineOver.steps[3]?.facts).toMatchObject({ maxPartySize: 2, partySize: 3 });

      const phoneOver = runPipeline(snap, phone("17:30", 3), NOW);
      expect(phoneOver).toMatchObject({
        outcome: "needs_override",
        code: "party_size",
        stoppedAt: 4,
      });
      expect(phoneOver.softLimits).toEqual(["party_size"]);

      expect(runPipeline(snap, online("17:30", 2), NOW).outcome).toBe("available");
    });

    it("never raises venue maxPartySize even on an unvalidated snapshot", () => {
      const snap = withPartyRange({ max: 10 }, 2);
      const onlineOver = runPipeline(snap, online("17:30", 3), NOW);
      expect(onlineOver).toMatchObject({
        outcome: "unavailable",
        code: "party_size",
        stoppedAt: 4,
      });
      expect(onlineOver.steps[3]?.facts).toMatchObject({ maxPartySize: 2 });
    });

    it("enforces partyRange.min as a party_size soft limit at Gate 4", () => {
      const snap = withPartyRange({ min: 3, max: 6 }, 8);

      const onlineUnder = runPipeline(snap, online("17:30", 2), NOW);
      expect(onlineUnder).toMatchObject({
        outcome: "unavailable",
        code: "party_size",
        stoppedAt: 4,
      });
      expect(onlineUnder.steps[3]?.facts).toMatchObject({ minPartySize: 3, maxPartySize: 6 });

      const phoneUnder = runPipeline(snap, phone("17:30", 2), NOW);
      expect(phoneUnder).toMatchObject({
        outcome: "needs_override",
        code: "party_size",
        stoppedAt: 4,
      });

      expect(runPipeline(snap, online("17:30", 3), NOW).outcome).toBe("available");
    });
  });
});
