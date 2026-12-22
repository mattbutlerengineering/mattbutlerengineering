import type { AvailabilityConfig, DateRule } from "@mbe/types";
import { describe, expect, it } from "vitest";
import { listSlots } from "./pipeline/list-slots.js";
import { createPipeline, runPipeline } from "./pipeline/run-pipeline.js";
import { blockedTableIdsAt, type BookingSnapshot, type EngineTable } from "./slots.js";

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
      closesAt: 1200,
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
      lastSeatingAt: 1470, // 00:30 next day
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

describe("listSlots", () => {
  it("lists interval seatings from open to last seating with free suitable tables", () => {
    const slots = listSlots(snapshot(), DATE, 3, "online", NOW);
    expect(slots.map((s) => s.start.toISOString())).toEqual([
      at("17:00").toISOString(),
      at("17:30").toISOString(),
      at("18:00").toISOString(),
    ]);
    expect(slots[0]).toMatchObject({
      venueServiceId: "vs-dinner",
      available: true,
      tables: [expect.objectContaining({ id: "t-4" })],
    });
  });

  it("lists only services open to the channel, and fixed seatings past midnight", () => {
    const phone = listSlots(snapshot(), DATE, 2, "phone", NOW).filter(
      (s) => s.venueServiceId === "vs-late"
    );
    expect(phone.map((s) => s.start.toISOString())).toEqual([
      at("23:00").toISOString(),
      at("00:30", "2026-11-07").toISOString(),
    ]);
    expect(
      listSlots(snapshot(), DATE, 2, "online", NOW).some((s) => s.venueServiceId === "vs-late")
    ).toBe(false);
  });

  it("marks a slot unavailable when every suitable table is booked", () => {
    const booked = snapshot({
      reservations: [
        { id: "r", tableId: "t-4", startTime: at("17:00"), endTime: at("18:30"), partySize: 4 },
      ],
    });
    const [first] = listSlots(booked, DATE, 3, "online", NOW);
    expect(first).toMatchObject({ available: false, reason: "no_table", tables: [] });
  });

  it("marks a slot unavailable when pacing is full", () => {
    const paced = snapshot({
      settings: { pacingRules: [{ maxCoversPerSlot: 4 }] },
      reservations: [
        { id: "r", tableId: "t-2", startTime: at("17:00"), endTime: at("18:15"), partySize: 2 },
      ],
    });
    const [first] = listSlots(paced, DATE, 3, "online", NOW);
    expect(first).toMatchObject({ available: false, reason: "pacing" });
  });

  it("lists nothing on a closed day or a closed channel", () => {
    const closedDay = withRules({ id: "c", kind: "closure", targetKind: "venue", startsOn: DATE });
    expect(listSlots(closedDay, DATE, 2, "online", NOW)).toEqual([]);
    const paused = withRules({
      id: "p",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: DATE,
    });
    expect(listSlots(paused, DATE, 2, "online", NOW)).toEqual([]);
    expect(listSlots(paused, DATE, 2, "phone", NOW)).not.toEqual([]);
  });

  it("leaves out seatings inside a closure band", () => {
    const band = withRules({
      id: "b",
      kind: "closure",
      targetKind: "venue",
      startsOn: DATE,
      window: { version: 1, from: 1050, to: 1080 },
    });
    expect(listSlots(band, DATE, 2, "online", NOW).map((s) => s.start.toISOString())).toEqual([
      at("17:00").toISOString(),
      at("18:00").toISOString(),
    ]);
  });

  it("drops blocked tables from a slot", () => {
    const blocked = withRules({
      id: "t",
      kind: "closure",
      targetKind: "tables",
      tableIds: ["t-4"],
      startsOn: DATE,
    });
    const [first] = listSlots(blocked, DATE, 2, "online", NOW);
    expect(first?.tables.map((t) => t.id)).toEqual(["t-2"]);
  });

  describe("party outside the venue's range (ADR-039)", () => {
    const capped = snapshot({ settings: { maxPartySize: 3 } });

    it("lists nothing online for a party over the maximum", () => {
      expect(listSlots(capped, DATE, 4, "online", NOW)).toEqual([]);
      expect(listSlots(capped, DATE, 3, "online", NOW)).not.toEqual([]);
    });

    it("still lists for staff, who may override the party limit with a reason", () => {
      expect(listSlots(capped, DATE, 4, "phone", NOW)).not.toEqual([]);
    });
  });

  describe("per-service pacing", () => {
    const withServicePacing = (covers: number, extra: Partial<BookingSnapshot> = {}) =>
      snapshot({
        config: {
          ...CONFIG,
          scheduleServices: CONFIG.scheduleServices.map((s) =>
            s.id === "dinner"
              ? { ...s, rules: { version: 1 as const, pacing: { covers, windowMinutes: 30 } } }
              : s
          ),
        },
        reservations: [
          { id: "r", tableId: "t-2", startTime: at("17:00"), endTime: at("18:15"), partySize: 2 },
        ],
        ...extra,
      });

    it("caps a service below the venue's cap", () => {
      const [first] = listSlots(
        withServicePacing(3, { settings: { pacingRules: [{ maxCoversPerSlot: 10 }] } }),
        DATE,
        2,
        "online",
        NOW
      );
      expect(first).toMatchObject({ available: false, reason: "pacing" });
    });

    it("never raises the venue's cap", () => {
      const [first] = listSlots(
        withServicePacing(10, { settings: { pacingRules: [{ maxCoversPerSlot: 3 }] } }),
        DATE,
        2,
        "online",
        NOW
      );
      expect(first).toMatchObject({ available: false, reason: "pacing" });
    });

    it("leaves a service without pacing on the venue's cap", () => {
      const slots = listSlots(
        withServicePacing(3, { settings: { pacingRules: [{ maxCoversPerSlot: 3 }] } }),
        DATE,
        2,
        "phone",
        NOW
      ).filter((s) => s.venueServiceId === "vs-late");
      expect(slots.every((s) => s.available)).toBe(true);
    });

    it("is a soft limit on runPipeline", () => {
      const result = runPipeline(
        withServicePacing(3),
        { start: at("17:00"), partySize: 2, channel: "phone" },
        NOW
      );
      expect(result).toMatchObject({ outcome: "needs_override", softLimits: ["pacing"] });
    });
  });

  it("applies Tonight's lowered pacing", () => {
    const tonight = snapshot({
      config: {
        ...CONFIG,
        dateRules: [
          {
            id: "n",
            kind: "tonight",
            targetKind: "venue",
            startsOn: DATE,
            payload: { version: 1, pacing: { covers: 2 } },
          },
        ],
      },
    });
    expect(listSlots(tonight, DATE, 3, "online", NOW)[0]).toMatchObject({
      available: false,
      reason: "pacing",
    });
  });

  it("skips a seating that falls in a spring-forward gap", () => {
    const spring = snapshot({
      config: {
        ...CONFIG,
        scheduleServices: [
          {
            id: "brunch",
            scheduleId: "regular",
            venueServiceId: "vs-dinner",
            opensAt: 90,
            lastSeatingAt: 210,
            closesAt: 300,
            seating: { version: 1, interval: 30 },
            bookingTypes: ["online"],
            weekdays: [],
            dayHours: { version: 1, sets: [] },
          },
        ],
      },
    });
    const starts = listSlots(spring, "2027-03-14", 2, "online", NOW).map((s) =>
      s.start.toISOString()
    );
    // 01:30 PST, then 02:00 and 02:30 don't exist, then 03:00 and 03:30 PDT.
    expect(starts).toEqual([
      "2027-03-14T09:30:00.000Z",
      "2027-03-14T10:00:00.000Z",
      "2027-03-14T10:30:00.000Z",
    ]);
  });
});

describe("runPipeline (via slots fixtures)", () => {
  it("is available for a listed slot", () => {
    expect(
      runPipeline(snapshot(), { start: at("17:30"), partySize: 2, channel: "online" }, NOW).outcome
    ).toBe("available");
  });

  it("is unavailable outside every service", () => {
    expect(
      runPipeline(snapshot(), { start: at("15:00"), partySize: 2, channel: "online" }, NOW)
    ).toMatchObject({ outcome: "unavailable", code: "outside_service" });
  });

  it("is unavailable on a closure, with the guest message", () => {
    const closed = withRules({
      id: "c",
      kind: "closure",
      targetKind: "venue",
      startsOn: DATE,
      guestMessage: "Private event tonight.",
    });
    expect(
      runPipeline(closed, { start: at("17:30"), partySize: 2, channel: "phone" }, NOW)
    ).toMatchObject({
      outcome: "unavailable",
      code: "closed",
      guestMessage: "Private event tonight.",
    });
  });

  it("is unavailable when the channel is closed", () => {
    expect(
      runPipeline(snapshot(), { start: at("23:00"), partySize: 2, channel: "online" }, NOW)
    ).toMatchObject({ outcome: "unavailable", code: "channel_not_offered" });
  });

  it("judges a past-midnight booking against the previous service day", () => {
    expect(
      runPipeline(
        snapshot(),
        { start: at("00:30", "2026-11-07"), partySize: 2, channel: "phone" },
        NOW
      ).outcome
    ).toBe("available");
  });

  it("needs_override after last seating, and is available with a staff override reason", () => {
    const request = { start: at("19:00"), partySize: 2, channel: "phone" as const };
    expect(runPipeline(snapshot(), request, NOW)).toMatchObject({
      outcome: "needs_override",
      softLimits: ["after_last_seating"],
    });
    expect(
      runPipeline(snapshot(), { ...request, override: { reason: "Regular" } }, NOW)
    ).toMatchObject({
      outcome: "available",
      overridden: ["after_last_seating"],
    });
    expect(runPipeline(snapshot(), { ...request, override: { reason: "  " } }, NOW).outcome).toBe(
      "needs_override"
    );
  });

  it("is unavailable online for a minute the listing never offers, but not for phone", () => {
    const off = { start: at("17:10"), partySize: 2 };
    expect(runPipeline(snapshot(), { ...off, channel: "online" }, NOW)).toMatchObject({
      outcome: "unavailable",
      code: "outside_service",
    });
    expect(runPipeline(snapshot(), { ...off, channel: "phone" }, NOW).outcome).toBe("available");
  });

  it("does not let an online off-grid start step past a pacing window", () => {
    const busy = snapshot({
      settings: { pacingRules: [{ maxCoversPerSlot: 1 }] },
      reservations: [
        {
          id: "r1",
          tableId: "t-4",
          partySize: 2,
          status: "confirmed",
          reservationTime: at("17:00"),
          duration: 90,
        } as never,
      ],
    });
    expect(
      runPipeline(busy, { start: at("17:01"), partySize: 2, channel: "online" }, NOW)
    ).toMatchObject({ outcome: "unavailable", code: "outside_service" });
  });

  it("does not let an online sub-minute offset step past a pacing window", () => {
    const busy = snapshot({
      settings: { pacingRules: [{ maxCoversPerSlot: 1 }] },
      reservations: [
        {
          id: "r1",
          tableId: "t-4",
          partySize: 2,
          status: "confirmed",
          reservationTime: at("17:00"),
          duration: 90,
        } as never,
      ],
    });
    const offset = new Date(at("17:00").getTime() + 30_000);
    expect(
      runPipeline(busy, { start: offset, partySize: 2, channel: "online" }, NOW)
    ).toMatchObject({ outcome: "unavailable", code: "outside_service" });
  });

  it("accepts only the first occurrence of a repeated fall-back hour online", () => {
    const fallBack: BookingSnapshot = snapshot({
      config: {
        ...CONFIG,
        scheduleServices: [
          {
            id: "night",
            scheduleId: "regular",
            venueServiceId: "vs-dinner",
            opensAt: 1500, // 01:00 next day
            lastSeatingAt: 1590,
            closesAt: 1620,
            seating: { version: 1, interval: 30 },
            bookingTypes: ["online", "phone"],
            weekdays: [],
            dayHours: { version: 1, sets: [] },
          },
        ],
      },
    });
    // 2026-10-31 service day; 01:30 on 2026-11-01 happens twice in Los Angeles.
    const request = (iso: string) => ({
      start: new Date(iso),
      partySize: 2,
      channel: "online" as const,
    });
    expect(runPipeline(fallBack, request("2026-11-01T08:30:00Z"), NOW).outcome).toBe("available");
    expect(runPipeline(fallBack, request("2026-11-01T09:30:00Z"), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "outside_service",
    });
  });

  it("never lets an override past a closure", () => {
    const closed = withRules({ id: "c", kind: "closure", targetKind: "venue", startsOn: DATE });
    expect(
      runPipeline(
        closed,
        { start: at("17:30"), partySize: 2, channel: "phone", override: { reason: "VIP" } },
        NOW
      ).outcome
    ).toBe("unavailable");
  });

  it("needs_override when pacing or party size is exceeded", () => {
    const strict = snapshot({
      settings: { pacingRules: [{ maxCoversPerSlot: 1 }], maxPartySize: 1 },
    });
    expect(
      runPipeline(strict, { start: at("17:00"), partySize: 2, channel: "phone" }, NOW)
    ).toMatchObject({
      outcome: "needs_override",
      softLimits: ["party_size", "pacing"],
    });
  });

  it("is unavailable on a blocked or conflicting requested table", () => {
    const blocked = withRules({
      id: "t",
      kind: "closure",
      targetKind: "tables",
      tableIds: ["t-4"],
      startsOn: DATE,
    });
    const blockedResult = runPipeline(
      blocked,
      { start: at("17:00"), partySize: 2, channel: "phone", tableId: "t-4" },
      NOW
    );
    expect(blockedResult).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(blockedResult.steps[7]?.facts).toMatchObject({ tableIssue: "table_blocked" });

    const booked = snapshot({
      reservations: [
        { id: "r", tableId: "t-4", startTime: at("17:00"), endTime: at("18:30"), partySize: 4 },
      ],
    });
    const bookedResult = runPipeline(
      booked,
      { start: at("17:30"), partySize: 2, channel: "phone", tableId: "t-4" },
      NOW
    );
    expect(bookedResult).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(bookedResult.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
  });

  it("is table_unavailable, not a conflict, for a named table that is inactive or too small (#7591)", () => {
    const req = { start: at("17:00"), channel: "phone" as const };
    const inactive = snapshot({
      tables: TABLES.map((t) => (t.id === "t-4" ? { ...t, isActive: false } : t)),
    });
    for (const [snap, body] of [
      [inactive, { ...req, partySize: 2, tableId: "t-4" }],
      [snapshot(), { ...req, partySize: 3, tableId: "t-2" }],
      [snapshot(), { ...req, partySize: 2, tableId: "missing" }],
    ] as const) {
      const result = runPipeline(snap, body, NOW);
      expect(result).toMatchObject({ outcome: "unavailable", code: "no_table" });
      expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "table_unavailable" });
    }
  });

  it("judges a requested table over the booking's real end, not the estimated one", () => {
    const later = snapshot({
      reservations: [
        { id: "r", tableId: "t-4", startTime: at("18:00"), endTime: at("19:00"), partySize: 2 },
      ],
    });
    const request = { start: at("17:00"), partySize: 2, channel: "phone" as const, tableId: "t-4" };
    expect(runPipeline(later, { ...request, end: at("18:00") }, NOW).outcome).toBe("available");
    const clash = runPipeline(later, { ...request, end: at("18:15") }, NOW);
    expect(clash).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(clash.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
  });

  it("is unavailable when no suitable table is free", () => {
    const full = snapshot({
      reservations: TABLES.map((t) => ({
        id: `r-${t.id}`,
        tableId: t.id,
        startTime: at("17:00"),
        endTime: at("19:00"),
        partySize: 2,
      })),
    });
    const result = runPipeline(full, { start: at("17:30"), partySize: 2, channel: "online" }, NOW);
    expect(result).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(result.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
  });
});

describe("listSlots ↔ runPipeline agreement (review follow-ups)", () => {
  it("never lists a seating at or after close", () => {
    const tonight = withRules({
      id: "n",
      kind: "tonight",
      targetKind: "venue",
      startsOn: DATE,
      payload: { version: 1, closeAt: 1050 },
    });
    const starts = listSlots(tonight, DATE, 2, "online", NOW).map((s) => s.minute);
    expect(starts).toEqual([1020]);
    for (const slot of listSlots(tonight, DATE, 2, "online", NOW)) {
      expect(
        runPipeline(tonight, { start: slot.start, partySize: 2, channel: "online" }, NOW).outcome
      ).toBe("available");
    }
  });

  it("drops a last seating equal to close", () => {
    const flush = snapshot({
      config: {
        ...CONFIG,
        scheduleServices: [{ ...CONFIG.scheduleServices[0]!, lastSeatingAt: 1200 }],
      },
    });
    expect(listSlots(flush, DATE, 2, "online", NOW).at(-1)?.minute).toBe(1170);
  });

  it("names the tables a block covers at the instant (blockedTableIdsAt)", () => {
    const blocked = withRules({
      id: "t",
      kind: "closure",
      targetKind: "tables",
      tableIds: ["t-4"],
      startsOn: DATE,
    });
    expect([...blockedTableIdsAt(blocked, at("17:30"))]).toEqual(["t-4"]);
    expect(blockedTableIdsAt(snapshot(), at("17:30")).size).toBe(0);
  });

  it("says booking_off for a booking-type closure", () => {
    const paused = withRules({
      id: "p",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: DATE,
      guestMessage: "Call us.",
    });
    expect(
      runPipeline(paused, { start: at("17:30"), partySize: 2, channel: "online" }, NOW)
    ).toMatchObject({
      outcome: "unavailable",
      code: "booking_off",
      guestMessage: "Call us.",
    });
  });

  it("createPipeline caches per-day resolutions while returning results identical to runPipeline()", () => {
    const closed = withRules({
      id: "c",
      kind: "closure",
      targetKind: "venue",
      startsOn: DATE,
      guestMessage: "Private event",
    });
    const cached = createPipeline(closed);
    for (const time of ["17:00", "18:30", "21:00", "03:00"]) {
      const req = { start: at(time), partySize: 2, channel: "phone" as const };
      expect(cached(req, NOW)).toEqual(runPipeline(closed, req, NOW));
    }
  });

  it("uses per-service durationRules for table conflict end time, falling back identically to venue settings (#12842)", () => {
    const venueSettings = {
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 60 }],
    };
    // Existing booking on t-4 from 18:15 to 19:30.
    // A new booking at 17:00:
    // - with venue rule (60 min): ends 18:00 -> NO conflict with 18:15
    // - with service rule (120 min): ends 19:00 -> CONFLICTS with 18:15
    const reservation = {
      id: "r-later",
      tableId: "t-4",
      startTime: at("18:15"),
      endTime: at("19:30"),
      partySize: 4,
    };

    const withoutServiceRules = snapshot({
      settings: venueSettings,
      reservations: [reservation],
    });
    const [slotFallback] = listSlots(withoutServiceRules, DATE, 3, "online", NOW);
    expect(slotFallback).toMatchObject({
      available: true,
      tables: [expect.objectContaining({ id: "t-4" })],
    });

    const withEmptyServiceRules = snapshot({
      settings: venueSettings,
      reservations: [reservation],
      config: {
        ...CONFIG,
        scheduleServices: [
          { ...CONFIG.scheduleServices[0]!, rules: { version: 1, durationRules: [] } },
          CONFIG.scheduleServices[1]!,
        ],
      },
    });
    expect(listSlots(withEmptyServiceRules, DATE, 3, "online", NOW)).toEqual(
      listSlots(withoutServiceRules, DATE, 3, "online", NOW)
    );

    const withServiceRules = snapshot({
      settings: venueSettings,
      reservations: [reservation],
      config: {
        ...CONFIG,
        scheduleServices: [
          {
            ...CONFIG.scheduleServices[0]!,
            rules: {
              version: 1,
              durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 120 }],
            },
          },
          CONFIG.scheduleServices[1]!,
        ],
      },
    });
    const [slotOverridden] = listSlots(withServiceRules, DATE, 3, "online", NOW);
    expect(slotOverridden).toMatchObject({ available: false, reason: "no_table", tables: [] });
  });

  it("uses per-service durationRules for combination conflict end time (#12842)", () => {
    const venueSettings = {
      durationRules: [{ minPartySize: 5, maxPartySize: 6, durationMinutes: 60 }],
    };
    const combinations = [
      { id: "combo-1", name: "2+4", tableIds: ["t-2", "t-4"], minSeats: 5, maxSeats: 6 },
    ];
    // Existing booking on t-4 from 18:15 to 19:30.
    // A new party of 6 at 17:00:
    // - with venue rule (60 min): ends 18:00 -> NO conflict with 18:15 -> combo available
    // - with service rule (120 min): ends 19:00 -> CONFLICTS with 18:15 -> combo unavailable
    const reservation = {
      id: "r-later",
      tableId: "t-4",
      startTime: at("18:15"),
      endTime: at("19:30"),
      partySize: 4,
    };

    const [fallbackSlot] = listSlots(
      snapshot({ settings: venueSettings, combinations, reservations: [reservation] }),
      DATE,
      6,
      "online",
      NOW
    );
    expect(fallbackSlot).toMatchObject({
      available: true,
      bestCombination: expect.objectContaining({ combinationId: "combo-1" }),
    });

    const [overriddenSlot] = listSlots(
      snapshot({
        settings: venueSettings,
        combinations,
        reservations: [reservation],
        config: {
          ...CONFIG,
          scheduleServices: [
            {
              ...CONFIG.scheduleServices[0]!,
              rules: {
                version: 1,
                durationRules: [{ minPartySize: 5, maxPartySize: 6, durationMinutes: 120 }],
              },
            },
            CONFIG.scheduleServices[1]!,
          ],
        },
      }),
      DATE,
      6,
      "online",
      NOW
    );
    expect(overriddenSlot).toMatchObject({ available: false, reason: "no_table", tables: [] });
  });
});
