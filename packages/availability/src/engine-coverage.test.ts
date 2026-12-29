import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { normalizeLegacyHours } from "./legacy-hours.js";
import { buildLegacyConfig } from "./legacy-migration.js";
import {
  hoursOf,
  targetOfBlock,
  exceptionCoversDate,
  blockCoversDateSimple,
} from "./layer-detail.js";
import { projectLegacyOperatingHoursV2 } from "./legacy-projection-v2.js";
import { reasonFromPipeline } from "./trace-day.js";
import {
  closesSeating,
  filterSuitableCombinations,
  isSeatingMinute,
  keptThroughClosureWith,
  owningServiceDayWith,
  seatingMinutes,
  selectBestCombination,
} from "./slots.js";
import {
  applyChangesV2,
  blockedTableIdsAtV2,
  conflictBufferAtV2,
  createDayResolverV2,
  currentServiceDateV2,
  diffDays,
  expandSectionBlocks,
  lastServiceDateV2,
  listSlotsV2,
  owningServiceDateV2,
  rebookOffers,
  resolveDaySummaryV2,
  resolveDayV2,
  runPipelineV2,
  stillClosedAfterReopenV2,
  traceDayV2,
  validateConfigV2,
  type BookingSnapshotV2,
  type ResolvedDay,
} from "./index.js";

function baseConfig(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
      seating: { version: 1 as const, interval: 30 },
      bookingTypes: ["online", "phone"],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

function baseSnapshot(
  config: AvailabilityConfigV2 = baseConfig(),
  overrides: Partial<BookingSnapshotV2> = {}
): BookingSnapshotV2 {
  return {
    timezone: "UTC",
    config,
    tables: [
      {
        id: "t-2",
        name: "T2",
        capacity: 2,
        minCovers: 1,
        maxCovers: 2,
        isActive: true,
        priority: 1,
        sectionId: "sec-main",
      },
      {
        id: "t-4",
        name: "T4",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 2,
        sectionId: "sec-bar",
      },
    ],
    reservations: [],
    holds: [],
    settings: { maxPartySize: 6, pacingRules: [{ maxCoversPerSlot: 20, timeWindowMinutes: 30 }] },
    ...overrides,
  };
}

describe("V2 engine coverage: legacy-hours & legacy-migration", () => {
  const newId = (() => {
    let n = 0;
    return () => `lid-${++n}`;
  })();

  it("normalises weekday, seed_array, and v2 shapes plus failure modes", () => {
    expect(normalizeLegacyHours(null).ok).toBe(false);
    expect(normalizeLegacyHours({ bogus: true }).ok).toBe(false);
    expect(normalizeLegacyHours({ version: 9, weekly: {}, overrides: [] }).ok).toBe(false);
    expect(normalizeLegacyHours({ monday: { open: "bad", close: "22:00" } }).ok).toBe(false);
    expect(
      normalizeLegacyHours(
        {
          monday: { open: "bad", close: "22:00" },
          tuesday: { open: "17:00:00", close: "22:00:00" },
          version: 1,
        },
        { lenient: true }
      ).ok
    ).toBe(true);
    expect(
      normalizeLegacyHours([
        { dayOfWeek: 0, openTime: "10:00", closeTime: "15:00", isClosed: false },
        { dayOfWeek: 1, openTime: "10:00", closeTime: "15:00", isClosed: true },
      ]).ok
    ).toBe(true);
    expect(
      normalizeLegacyHours({
        version: 2,
        weekly: { friday: [{ name: "Late", open: "22:00", close: "02:00" }] },
        overrides: [
          {
            date: "2026-12-31",
            windows: [{ name: "NYE", open: "18:00", close: "01:00" }],
            note: "Party",
          },
        ],
      }).ok
    ).toBe(true);
    expect(
      normalizeLegacyHours({
        version: 2,
        weekly: {},
        overrides: [{ date: "not-a-date", windows: [] }],
      }).ok
    ).toBe(false);
    expect(
      normalizeLegacyHours({
        version: 2,
        weekly: {},
        overrides: [{ date: "2026-12-25", windows: [{ open: "10:00", close: "12:00" }] }],
      }).ok
    ).toBe(true);
  });

  it("rejects malformed legacy-hours inputs the aggregate coverage threshold let through untested", () => {
    // Non-string and out-of-range times fail the window instead of silently closing the day.
    expect(normalizeLegacyHours({ monday: { open: 900, close: "22:00" } })).toEqual({
      ok: false,
      reason: "unreadable_time",
      detail: 'monday: open 900, close "22:00"',
    });
    expect(normalizeLegacyHours({ monday: { open: "24:30", close: "22:00" } })).toEqual({
      ok: false,
      reason: "unreadable_time",
      detail: 'monday: open "24:30", close "22:00"',
    });
    // An open equal to close seats nobody; it is dropped, not an error.
    const zeroDuration = normalizeLegacyHours({ monday: { open: "17:00", close: "17:00" } });
    expect(zeroDuration.ok).toBe(true);
    if (zeroDuration.ok) expect(zeroDuration.hours.weekly.monday).toEqual([]);
    // seed_array: an empty array has no dayOfWeek rows to validate, so it reads as the wrong shape.
    expect(normalizeLegacyHours([])).toEqual({
      ok: false,
      reason: "unknown_shape",
      detail: "array rows lack a 0-6 dayOfWeek",
    });
    // v2: a non-object `weekly` is the wrong shape.
    expect(normalizeLegacyHours({ version: 2, weekly: "bogus", overrides: [] })).toEqual({
      ok: false,
      reason: "unknown_shape",
      detail: "v2 document has no weekly object",
    });
    // v2: a non-array `overrides` fails the venue as a date problem.
    expect(normalizeLegacyHours({ version: 2, weekly: {}, overrides: "bogus" })).toEqual({
      ok: false,
      reason: "unreadable_date",
      detail: "date: overrides is not an array",
    });
    // v2: an override whose `windows` is not an array, or holds a non-object entry, fails.
    expect(
      normalizeLegacyHours({
        version: 2,
        weekly: {},
        overrides: [{ date: "2026-12-25", windows: "bogus" }],
      }).ok
    ).toBe(false);
    expect(
      normalizeLegacyHours({
        version: 2,
        weekly: {},
        overrides: [{ date: "2026-12-25", windows: [42] }],
      }).ok
    ).toBe(false);
    // v2: a repeated override date keeps the first entry and drops the rest.
    const deduped = normalizeLegacyHours({
      version: 2,
      weekly: {},
      overrides: [
        { date: "2026-12-25", windows: [], note: "first" },
        { date: "2026-12-25", windows: [], note: "second" },
      ],
    });
    expect(deduped.ok).toBe(true);
    if (deduped.ok)
      expect(deduped.hours.overrides).toEqual([{ date: "2026-12-25", windows: [], note: "first" }]);
    // v2: a closed override ignores a stray windows array, and a note is carried through.
    const closedWithWindows = normalizeLegacyHours({
      version: 2,
      weekly: {},
      overrides: [
        { date: "2026-12-25", closed: true, windows: [{ open: "10:00", close: "12:00" }] },
      ],
    });
    expect(closedWithWindows.ok).toBe(true);
    if (closedWithWindows.ok) {
      expect(closedWithWindows.hours.overrides).toEqual([{ date: "2026-12-25", windows: [] }]);
    }
    // Overrides are optional: omitting the field entirely is not a failure.
    expect(normalizeLegacyHours({ version: 2, weekly: {} }).ok).toBe(true);
    // A raw value that is neither an object nor an array is the wrong shape, named by its type.
    expect(normalizeLegacyHours("bogus")).toEqual({
      ok: false,
      reason: "unknown_shape",
      detail: "unexpected string value",
    });
    // v2: a zero-duration window inside an override's own windows array is dropped, not an error.
    const overrideZeroDuration = normalizeLegacyHours({
      version: 2,
      weekly: {},
      overrides: [{ date: "2026-12-25", windows: [{ open: "10:00", close: "10:00" }] }],
    });
    expect(overrideZeroDuration.ok).toBe(true);
    if (overrideZeroDuration.ok) {
      expect(overrideZeroDuration.hours.overrides).toEqual([{ date: "2026-12-25", windows: [] }]);
    }
    // v2: an override entry that is not an object at all is reported by its value, not a `.date`.
    expect(normalizeLegacyHours({ version: 2, weekly: {}, overrides: [42] })).toEqual({
      ok: false,
      reason: "unreadable_date",
      detail: "date: override date 42",
    });
    // v2: an override with no note carries none, rather than an empty string or undefined one.
    const noNote = normalizeLegacyHours({
      version: 2,
      weekly: {},
      overrides: [{ date: "2026-12-25", windows: [] }],
    });
    expect(noNote.ok).toBe(true);
    if (noNote.ok) expect(noNote.hours.overrides).toEqual([{ date: "2026-12-25", windows: [] }]);
    // v2: overrides come back sorted by date, out-of-order input included.
    const sorted = normalizeLegacyHours({
      version: 2,
      weekly: {},
      overrides: [
        { date: "2026-12-25", windows: [] },
        { date: "2026-11-01", windows: [] },
        { date: "2026-12-01", windows: [] },
      ],
    });
    expect(sorted.ok).toBe(true);
    if (sorted.ok) {
      expect(sorted.hours.overrides.map((o) => o.date)).toEqual([
        "2026-11-01",
        "2026-12-01",
        "2026-12-25",
      ]);
    }
    // A day with two windows comes back sorted by open time, out-of-order input included
    // (every other case here has at most one window a day, so the sort never ran).
    const multiWindow = normalizeLegacyHours({
      version: 2,
      weekly: {
        monday: [
          { open: "20:00", close: "23:00" },
          { open: "11:00", close: "14:00" },
        ],
      },
      overrides: [],
    });
    expect(multiWindow.ok).toBe(true);
    if (multiWindow.ok) {
      expect(multiWindow.hours.weekly.monday.map((w) => w.open)).toEqual([11 * 60, 20 * 60]);
    }
  });

  it("handles buildLegacyConfig strict refusals, implausible spans, and lenient fixed steps", () => {
    const parsed = normalizeLegacyHours({
      monday: { open: "17:00", close: "22:00" },
      tuesday: { open: "17:00", close: "23:00" },
      wednesday: { open: "17:00", close: "17:30" },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(
      buildLegacyConfig({ hours: parsed.hours, slotIntervalMinutes: 0, today: "2026-12-01", newId })
        .ok
    ).toBe(false);
    expect(
      buildLegacyConfig({ hours: parsed.hours, lastSeatingBuffer: -5, today: "2026-12-01", newId })
        .ok
    ).toBe(false);

    const fixed = buildLegacyConfig({
      hours: parsed.hours,
      slotIntervalMinutes: 300,
      lastSeatingBuffer: 30.5,
      today: "2026-12-01",
      newId,
      lenient: true,
    });
    expect(fixed.ok).toBe(true);

    const wrapped = normalizeLegacyHours({ monday: { open: "09:00", close: "08:00" } });
    expect(wrapped.ok).toBe(true);
    if (!wrapped.ok) return;
    expect(buildLegacyConfig({ hours: wrapped.hours, today: "2026-12-01", newId }).ok).toBe(false);
    expect(
      buildLegacyConfig({ hours: wrapped.hours, today: "2026-12-01", newId, lenient: true }).ok
    ).toBe(true);
  });
});

describe("V2 engine coverage: layer-detail, slots, combinations, trace & pipeline", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  it("covers layer-detail helpers and slots helpers", () => {
    expect(hoursOf([{ name: "Dinner", opensAt: 1020, closesAt: 1380 }])).toEqual([
      { name: "Dinner", opensAt: 1020, closesAt: 1380 },
    ]);
    expect(
      targetOfBlock({
        id: "b1",
        targetKind: "channel",
        channels: ["online"],
        startsOn: "2026-12-10",
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      })
    ).toEqual({ kind: "booking", bookingTypes: ["online"] });
    expect(
      targetOfBlock({
        id: "b2",
        targetKind: "section",
        sectionId: "sec-1",
        startsOn: "2026-12-10",
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      })
    ).toEqual({ kind: "tables", sectionId: "sec-1" });
    expect(
      targetOfBlock({
        id: "b3",
        targetKind: "table",
        tableIds: ["t1"],
        startsOn: "2026-12-10",
        repeatWeekdays: [],
        excludedDates: [],
        source: "manual",
      })
    ).toEqual({ kind: "tables" });
    expect(
      targetOfBlock(
        {
          id: "b4",
          targetKind: "service",
          venueServiceId: "vs-1",
          startsOn: "2026-12-10",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
        "Dinner"
      )
    ).toEqual({ kind: "service", serviceName: "Dinner" });
    expect(
      exceptionCoversDate(
        {
          id: "e1",
          kind: "closed",
          startsOn: "2026-12-10",
          endsOn: "2026-12-12",
          source: "manual",
        },
        "2026-12-11"
      )
    ).toBe(true);
    expect(
      exceptionCoversDate(
        {
          id: "e2",
          kind: "closed",
          startsOn: "2026-12-10",
          endsOn: "2026-12-12",
          source: "tonight",
        },
        "2026-12-11"
      )
    ).toBe(false);
    expect(
      exceptionCoversDate(
        {
          id: "e3",
          kind: "closed",
          startsOn: "2026-12-10",
          endsOn: "2026-12-12",
          source: "manual",
          deletedAt: "2026-12-01T00:00:00Z",
        },
        "2026-12-11"
      )
    ).toBe(false);
    expect(
      blockCoversDateSimple(
        {
          id: "b5",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: null,
          repeatWeekdays: [1],
          excludedDates: ["2026-12-14"],
          source: "manual",
        },
        "2026-12-07"
      )
    ).toBe(true);
    expect(
      blockCoversDateSimple(
        {
          id: "b6",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: null,
          repeatWeekdays: [1],
          excludedDates: ["2026-12-14"],
          source: "manual",
        },
        "2026-12-14"
      )
    ).toBe(false);
    expect(
      blockCoversDateSimple(
        {
          id: "b7",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: "2026-12-10",
          repeatWeekdays: [],
          excludedDates: [],
          source: "tonight",
        },
        "2026-12-01"
      )
    ).toBe(true);
    expect(
      blockCoversDateSimple(
        {
          id: "b8",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: "2026-12-10",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
          deletedAt: "2026-12-01T00:00:00Z",
        },
        "2026-12-01"
      )
    ).toBe(false);

    const fixedSvc = {
      venueServiceId: "vs-dinner",
      name: "Dinner",
      opensAt: 1020,
      lastSeatingAt: 1200,
      closesAt: 1320,
      seating: { version: 1 as const, fixed: [1080, 1020, 1080, 1400] },
      bookingTypes: ["online" as const, "phone" as const],
    };
    expect(seatingMinutes(fixedSvc)).toEqual([1020, 1080]);
    expect(isSeatingMinute(fixedSvc, 1080)).toBe(true);
    expect(isSeatingMinute(fixedSvc, 1050)).toBe(false);
    expect(isSeatingMinute(fixedSvc, 1400)).toBe(false);

    expect(
      closesSeating(
        { ruleId: "r1", targetKind: "venue", from: 1000, to: 1200 },
        1100,
        "vs-dinner",
        "online"
      )
    ).toBe(true);
    expect(
      closesSeating(
        { ruleId: "r2", targetKind: "service", venueServiceId: "vs-dinner", from: 1000, to: 1200 },
        1100,
        "vs-dinner",
        "online"
      )
    ).toBe(true);
    expect(
      closesSeating(
        { ruleId: "r3", targetKind: "booking", bookingTypes: ["online"], from: 1000, to: 1200 },
        1100,
        "vs-dinner",
        "phone"
      )
    ).toBe(false);
    expect(
      closesSeating(
        { ruleId: "r4", targetKind: "tables", from: 1000, to: 1200 },
        1100,
        "vs-dinner",
        "online"
      )
    ).toBe(false);

    const tables = [
      { id: "t1", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, sectionId: "s1" },
      { id: "t2", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, sectionId: "s1" },
    ];
    expect(
      filterSuitableCombinations(
        [{ id: "c1", name: "Big", tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 }],
        tables,
        6,
        "s1"
      )
    ).toHaveLength(1);
    expect(
      filterSuitableCombinations(
        [
          {
            id: "c1",
            name: "Off",
            tableIds: ["t1", "t2"],
            minSeats: 5,
            maxSeats: 8,
            isActive: false,
          },
        ],
        tables,
        6
      )
    ).toEqual([]);
    expect(
      selectBestCombination([
        {
          combinationId: "b",
          name: "B",
          tableId: "t1",
          tableIds: ["t1", "t2"],
          minSeats: 4,
          maxSeats: 8,
        },
        {
          combinationId: "a",
          name: "A",
          tableId: "t1",
          tableIds: ["t1", "t2"],
          minSeats: 4,
          maxSeats: 6,
        },
      ])[0]?.combinationId
    ).toBe("a");
  });

  it("covers all reasonFromPipeline branches and traceDayV2 options", () => {
    const day: ResolvedDay = {
      serviceDate: "2026-12-15",
      scheduleId: "ws-default",
      services: [],
      bookingOpen: { online: true, phone: true, waitlist: true },
      closures: [{ ruleId: "b-1", targetKind: "venue", from: 1020, to: 1140 }],
      explanation: [],
    };
    const mk = (
      code: string,
      stoppedAt: number,
      facts: Record<string, string | number | boolean | null>
    ) => {
      const steps = Array.from({ length: 8 }, (_, i) => ({
        gate: "capacity" as const,
        index: i + 1,
        status: i + 1 === stoppedAt ? ("stop" as const) : ("pass" as const),
        facts: i + 1 === stoppedAt ? facts : {},
      }));
      return {
        outcome: "unavailable" as const,
        code,
        stoppedAt,
        softLimits: [],
        serviceDate: "2026-12-15",
        minute: 1080,
        steps,
      };
    };

    expect(
      reasonFromPipeline(
        {
          outcome: "available",
          softLimits: [],
          serviceDate: "2026-12-15",
          minute: 1080,
          steps: [],
        },
        day,
        "online",
        2,
        1
      )
    ).toBeUndefined();
    expect(
      reasonFromPipeline(
        {
          outcome: "needs_override",
          softLimits: ["pacing"],
          serviceDate: "2026-12-15",
          minute: 1080,
          steps: Array.from({ length: 8 }, () => ({
            gate: "capacity",
            index: 8,
            status: "soft",
            facts: {
              pacingScope: "service",
              pacingLimit: 4,
              pacingWindowMinutes: 15,
              pacingCovers: 4,
            },
          })),
        },
        day,
        "phone",
        2,
        1
      )
    ).toMatchObject({ code: "pacing", scope: "service" });
    expect(
      reasonFromPipeline(
        {
          outcome: "needs_override",
          softLimits: ["party_size"],
          serviceDate: "2026-12-15",
          minute: 1080,
          steps: [],
        },
        day,
        "phone",
        8,
        1
      )
    ).toBeUndefined();
    expect(
      reasonFromPipeline(mk("booking_off", 1, {}) as never, day, "online", 2, 1)
    ).toMatchObject({ code: "booking_paused" });
    expect(
      reasonFromPipeline(
        mk("too_soon", 2, { earliest: "2026-12-15T18:00:00Z" }) as never,
        day,
        "online",
        2,
        1
      )
    ).toMatchObject({ code: "before_earliest" });
    expect(
      reasonFromPipeline(
        mk("too_far", 2, { latestLocalDate: "2026-12-20" }) as never,
        day,
        "online",
        2,
        1
      )
    ).toMatchObject({ code: "after_latest_date" });
    expect(
      reasonFromPipeline(mk("closed", 3, { ruleId: "b-1" }) as never, day, "online", 2, 1)
    ).toMatchObject({ code: "closure", ruleId: "b-1" });
    expect(
      reasonFromPipeline(mk("channel_not_offered", 4, {}) as never, day, "online", 2, 1)
    ).toMatchObject({ code: "channel_not_offered" });
    expect(
      reasonFromPipeline(mk("party_size", 4, { maxPartySize: 4 }) as never, day, "online", 6, 1)
    ).toMatchObject({ code: "party_size", maxPartySize: 4 });
    expect(
      reasonFromPipeline(
        mk("blocked", 6, { ruleId: "b-2", targetKind: "service", from: 1020, to: 1080 }) as never,
        day,
        "online",
        2,
        1
      )
    ).toMatchObject({ code: "closure", targetKind: "service" });
    expect(reasonFromPipeline(mk("no_table", 8, {}) as never, day, "online", 2, 0)).toMatchObject({
      code: "no_suitable_table",
    });
    expect(reasonFromPipeline(mk("no_table", 8, {}) as never, day, "online", 2, 2)).toMatchObject({
      code: "no_free_table",
      suitableTables: 2,
    });
    expect(
      reasonFromPipeline(
        mk("pacing", 8, { pacingLimit: 4, pacingCovers: 4 }) as never,
        day,
        "online",
        2,
        1
      )
    ).toMatchObject({ code: "pacing", scope: "venue" });
    expect(reasonFromPipeline(mk("unknown", 8, {}) as never, day, "online", 2, 1)).toBeUndefined();
  });

  it("covers V2 pipeline gates: combinations, channel/service/venue blocks, overrides, tonight pacing & open-ended schedules", () => {
    const cfg = baseConfig({
      weeklySchedules: [
        { id: "ws-default", name: "Regular", isDefault: true },
        { id: "ws-summer", name: "Summer", isDefault: false },
      ],
      weeklyScheduleServices: [
        ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          id: `wss-${weekday}`,
          weeklyScheduleId: "ws-default",
          venueServiceId: "vs-dinner",
          weekday,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
          seating: { version: 1 as const, interval: 30 },
          bookingTypes: ["online" as const, "phone" as const],
          rules: {
            bufferMinutes: 15,
            partyRange: { min: 2, max: 6 },
            pacing: { covers: 20, windowMinutes: 30 },
          },
        })),
        {
          id: "wss-summer-1",
          weeklyScheduleId: "ws-summer",
          venueServiceId: "vs-dinner",
          weekday: 1,
          opensAt: 960,
          lastSeatingAt: 1200,
          closesAt: 1320,
          seating: { version: 1 as const, interval: 30 },
          bookingTypes: ["online" as const, "phone" as const],
        },
      ],
      dateExceptions: [
        {
          id: "ex-summer",
          kind: "use_schedule",
          startsOn: "2027-06-01",
          endsOn: null,
          scheduleId: "ws-summer",
          source: "manual",
        },
        {
          id: "ex-meta",
          kind: "different_hours",
          startsOn: "2026-12-15",
          endsOn: "2026-12-15",
          services: null,
          pacingCap: 6,
          guestMessage: "Quiet night",
          source: "tonight",
        },
      ],
      availabilityBlocks: [
        {
          id: "blk-ch",
          targetKind: "channel",
          channels: ["online"],
          startsOn: "2026-12-16",
          endsOn: "2026-12-16",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "pause",
        },
        {
          id: "blk-win",
          targetKind: "venue",
          startsOn: "2026-12-17",
          endsOn: "2026-12-17",
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 1080, to: 1140 },
          source: "tonight",
        },
        {
          id: "blk-svc",
          targetKind: "service",
          venueServiceId: "vs-dinner",
          startsOn: "2026-12-18",
          endsOn: "2026-12-18",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
        {
          id: "blk-tbl",
          targetKind: "table",
          tableIds: ["t-2"],
          startsOn: "2026-12-19",
          endsOn: "2026-12-19",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    const snap = baseSnapshot(cfg, {
      combinations: [
        {
          id: "combo-6",
          name: "Join 2+4",
          tableIds: ["t-2", "t-4"],
          minSeats: 5,
          maxSeats: 6,
          isActive: true,
        },
      ],
    });

    // Gate 1: whole-day channel block stops online, phone passes
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-16T18:00:00Z"), partySize: 2, channel: "online" },
        now
      ).code
    ).toBe("booking_off");
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-16T18:00:00Z"), partySize: 2, channel: "phone" },
        now
      ).outcome
    ).toBe("available");

    // Gate 2: booking window
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T18:00:00Z"), partySize: 2, channel: "online" },
        now,
        { window: { earliest: new Date("2026-12-15T00:00:00Z"), latestLocalDate: "2026-12-20" } }
      ).code
    ).toBe("too_soon");
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-25T18:00:00Z"), partySize: 2, channel: "online" },
        now,
        { window: { earliest: now, latestLocalDate: "2026-12-20" } }
      ).code
    ).toBe("too_far");

    // Gate 4: partyRange.min & max
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T18:00:00Z"), partySize: 1, channel: "online" },
        now
      ).code
    ).toBe("party_size");
    // Gate 5: after last seating (phone override vs online stop)
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T22:00:00Z"), partySize: 2, channel: "online" },
        now
      ).code
    ).toBe("after_last_seating");
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T22:00:00Z"), partySize: 2, channel: "phone" },
        now
      ).outcome
    ).toBe("needs_override");
    expect(
      runPipelineV2(
        snap,
        {
          start: new Date("2026-12-14T22:00:00Z"),
          partySize: 2,
          channel: "phone",
          override: { reason: "VIP" },
        },
        now
      ).outcome
    ).toBe("available");
    // Gate 6: windowed venue block
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-17T18:00:00Z"), partySize: 2, channel: "online" },
        now
      ).code
    ).toBe("blocked");
    // Whole-day service block closes day
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-18T18:00:00Z"), partySize: 2, channel: "online" },
        now
      ).code
    ).toBe("closed");
    // Gate 7: guest access
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T18:00:00Z"), partySize: 2, channel: "online" },
        now,
        { guest: { audienceAllowed: false, underCap: true } }
      ).code
    ).toBe("members_only");
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-12-14T18:00:00Z"), partySize: 2, channel: "online" },
        now,
        { guest: { audienceAllowed: true, underCap: false } }
      ).code
    ).toBe("guest_cap");
    // Gate 8: table combination & blocked table
    expect(
      runPipelineV2(
        snap,
        {
          start: new Date("2026-12-14T18:00:00Z"),
          partySize: 6,
          channel: "online",
          combinationId: "combo-6",
        },
        now
      ).outcome
    ).toBe("available");
    expect(
      runPipelineV2(
        snap,
        {
          start: new Date("2026-12-19T18:00:00Z"),
          partySize: 2,
          channel: "online",
          tableId: "t-2",
        },
        now
      ).code
    ).toBe("no_table");
    expect(
      runPipelineV2(
        snap,
        {
          start: new Date("2026-12-19T18:00:00Z"),
          partySize: 6,
          channel: "online",
          combinationId: "combo-6",
        },
        now
      ).code
    ).toBe("no_table");

    // keptThroughClosureWith + owningServiceDayWith + owningServiceDateV2 + resolver + trace + projection + overlap
    const resolve = createDayResolverV2(snap);
    expect(
      owningServiceDayWith("UTC", new Date("2026-12-14T18:00:00Z"), resolve)?.serviceDate
    ).toBe("2026-12-14");
    expect(owningServiceDateV2(snap, new Date("2026-12-14T18:00:00Z"))).toBe("2026-12-14");
    expect(
      keptThroughClosureWith(
        "UTC",
        {
          start: new Date("2026-12-17T19:30:00Z"),
          partySize: 2,
          channel: "phone",
          movingFrom: new Date("2026-12-17T18:00:00Z"),
        },
        "2026-12-17",
        resolve,
        resolve
      )
    ).toBe(true);

    expect(
      traceDayV2(snap, "2026-12-15", { partySize: 2, now, channel: "online" }).times.length
    ).toBeGreaterThan(0);
    expect(
      traceDayV2(snap, "2026-12-17", { partySize: 2, now, channel: "online" }).times.some(
        (t) => t.reason?.code === "closure"
      )
    ).toBe(true);
    expect(projectLegacyOperatingHoursV2(cfg, "2027-06-07").monday).toEqual({
      open: "16:00",
      close: "22:00",
    });

    const excMeta = cfg.dateExceptions[1]!;
    expect(resolveDayV2(snap, "2026-12-15").pacingCovers).toBe(6);
    expect(resolveDaySummaryV2(snap, "2026-12-16").bookingOpen.online).toBe(false);
    expect(
      stillClosedAfterReopenV2(cfg, { kind: "exception", exception: excMeta }, "2026-12-15")
        .everyDate
    ).toBe(false);
    expect(
      stillClosedAfterReopenV2(
        cfg,
        { kind: "block", block: cfg.availabilityBlocks[0]! },
        "2026-12-16"
      ).everyDate
    ).toBe(false);

    // misc helpers
    expect(validateConfigV2(cfg)).toBeDefined();
    expect(
      listSlotsV2(snap, "2026-12-14", 6, "online", now).some(
        (s) => s.bestCombination?.combinationId === "combo-6"
      )
    ).toBe(true);
    expect(
      diffDays(snap, baseSnapshot(), ["2026-12-17"], {
        partySize: 2,
        channel: "online",
        now,
        bookableOnly: true,
      })[0]?.added.length
    ).toBeGreaterThan(0);
    expect(
      rebookOffers(snap, { startTime: new Date("2026-12-14T18:00:00Z"), partySize: 2 }, now).kind
    ).toBe("offers");
    expect(
      conflictBufferAtV2(snap, new Date("2026-12-14T18:00:00Z"))?.forExisting(
        new Date("2026-12-14T18:00:00Z")
      )
    ).toBe(15);
    expect(blockedTableIdsAtV2(snap, new Date("2026-12-19T18:00:00Z")).has("t-2")).toBe(true);
    expect(currentServiceDateV2(snap, new Date("2026-12-14T18:00:00Z"))).toBe("2026-12-14");
    expect(lastServiceDateV2(snap, new Date("2026-12-14T18:00:00Z"))).toBe("2026-12-14");
    expect(
      expandSectionBlocks(
        [
          {
            id: "s1",
            targetKind: "section",
            sectionId: "sec-x",
            startsOn: "2026-12-14",
            repeatWeekdays: [],
            excludedDates: [],
            source: "manual",
          },
        ],
        new Map()
      )[0]
    ).toMatchObject({ tableIds: [] });
    expect(
      applyChangesV2(
        cfg,
        { upsert: {}, remove: { dateExceptions: ["ex-meta"], weeklySchedules: ["ws-summer"] } },
        now.toISOString()
      ).dateExceptions
    ).toHaveLength(1);
  });
});
