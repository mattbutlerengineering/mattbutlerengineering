import { describe, expect, it } from "vitest";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import { parseV2Conflict } from "./conflict-v2.js";
import {
  buildDefaultMatrix,
  buildFutureRegularTransition,
  compareSchedules,
  duplicateWeeklySchedule,
  getAlternateSchedules,
  getDefaultSchedule,
  groupServiceDays,
  scheduleReferences,
  upsertWeekdayService,
} from "./schedule-v2.js";
import {
  buildReplaceExceptionAlongside,
  buildTrimExceptionAlongside,
  findConflictingException,
  isMetadataOnlyException,
  regularServicesOn,
  splitClosedRangeAroundDate,
} from "./exceptions-v2.js";
import {
  blocksAffectingReservations,
  countSectionTables,
  findActiveOnlinePauseBlock,
  findConflictingBlock,
  hasBroaderClosure,
  toggleExcludedDate,
} from "./blocks-v2.js";

const DEFAULT_SCHEDULE: WeeklySchedule = {
  id: "ws-default",
  name: "Regular hours",
  isDefault: true,
};

const SUMMER_SCHEDULE: WeeklySchedule = {
  id: "ws-summer",
  name: "Summer hours",
  isDefault: false,
};

const DINNER_MON: WeeklyScheduleService = {
  id: "wss-dinner-1",
  weeklyScheduleId: "ws-default",
  venueServiceId: "svc-dinner",
  weekday: 1,
  opensAt: 1020,
  lastSeatingAt: 1290,
  closesAt: 1380,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
  rules: { version: 1, pacing: { covers: 20, windowMinutes: 30 }, bufferMinutes: 15 },
};

const SUMMER_DINNER_MON: WeeklyScheduleService = {
  id: "wss-summer-1",
  weeklyScheduleId: "ws-summer",
  venueServiceId: "svc-dinner",
  weekday: 1,
  opensAt: 960,
  lastSeatingAt: 1320,
  closesAt: 1410,
  seating: { version: 1, interval: 30 },
  bookingTypes: ["online"],
  rules: { version: 1, bufferMinutes: 10 },
};

const BASE_CONFIG: AvailabilityConfigV2 = {
  venueServices: [
    { id: "svc-dinner", name: "Dinner", position: 0 },
    { id: "svc-lunch", name: "Lunch", position: 1 },
  ],
  weeklySchedules: [DEFAULT_SCHEDULE, SUMMER_SCHEDULE],
  weeklyScheduleServices: [DINNER_MON, SUMMER_DINNER_MON],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

describe("conflict-v2", () => {
  it("parses exception_conflict from 422 invalid-config problem details", () => {
    const error = {
      problemDetails: {
        status: 422,
        code: "invalid-config",
        detail: "The configuration is not valid.",
        issues: [
          {
            path: "dateExceptions[1]",
            code: "exception_conflict",
            message: "Overlaps an existing exception.",
            exceptionIds: ["ex-1", "ex-2"],
            firstConflictDate: "2027-07-04",
          },
        ],
      },
    };
    const conflict = parseV2Conflict(error);
    expect(conflict).toEqual({
      kind: "exception_conflict",
      exceptionIds: ["ex-1", "ex-2"],
      firstConflictDate: "2027-07-04",
      message: "Overlaps an existing exception.",
    });
  });

  it("parses block_conflict with target and overlapWindow", () => {
    const error = {
      problemDetails: {
        status: 422,
        code: "invalid-config",
        detail: "The block conflicts.",
        issues: [
          {
            path: "availabilityBlocks[1]",
            code: "block_conflict",
            message: "Overlaps an existing block on the same target.",
            blockIds: ["blk-1", "blk-2"],
            sharedTarget: { targetKind: "section", sectionId: "sec-patio" },
            firstConflictDate: "2027-06-15",
            overlapWindow: { from: 1020, to: 1140 },
          },
        ],
      },
    };
    expect(parseV2Conflict(error)).toEqual({
      kind: "block_conflict",
      blockIds: ["blk-1", "blk-2"],
      sharedTarget: { targetKind: "section", sectionId: "sec-patio" },
      firstConflictDate: "2027-06-15",
      overlapWindow: { from: 1020, to: 1140 },
      message: "Overlaps an existing block on the same target.",
    });
  });

  it("returns null for unrelated errors", () => {
    expect(parseV2Conflict(new Error("boom"))).toBeNull();
  });
});

describe("schedule-v2", () => {
  it("finds default and alternate schedules (ignoring archived)", () => {
    const config: AvailabilityConfigV2 = {
      ...BASE_CONFIG,
      weeklySchedules: [
        ...BASE_CONFIG.weeklySchedules,
        { id: "ws-old", name: "Old", isDefault: false, archivedAt: "2026-01-01T00:00:00Z" },
      ],
    };
    expect(getDefaultSchedule(config)?.id).toBe("ws-default");
    expect(getAlternateSchedules(config).map((s) => s.id)).toEqual(["ws-summer"]);
  });

  it("builds a 7-day matrix carrying pacing and bufferMinutes", () => {
    const matrix = buildDefaultMatrix(BASE_CONFIG, "ws-default");
    expect(matrix).toHaveLength(2);
    expect(matrix[0]?.venueServiceId).toBe("svc-dinner");
    expect(matrix[0]?.days[1]?.rules?.bufferMinutes).toBe(15);
    expect(matrix[0]?.days[1]?.rules?.pacing).toEqual({ covers: 20, windowMinutes: 30 });
    expect(matrix[0]?.days[2]).toBeNull();
  });

  it("updates or clears a single weekday row cleanly", () => {
    const updated = upsertWeekdayService(
      BASE_CONFIG.weeklyScheduleServices,
      "ws-default",
      "svc-dinner",
      2,
      {
        opensAt: 1050,
        lastSeatingAt: 1290,
        closesAt: 1380,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
        rules: { version: 1, bufferMinutes: 20 },
      },
      () => "wss-new"
    );
    expect(updated.find((r) => r.id === "wss-new")?.weekday).toBe(2);
    const cleared = upsertWeekdayService(updated, "ws-default", "svc-dinner", 2, null, () => "x");
    expect(cleared.find((r) => r.id === "wss-new")).toBeUndefined();
  });

  it("builds a future regular-hours transition end-dating an existing open-ended use_schedule", () => {
    const priorOpen: DateException = {
      id: "ex-open",
      kind: "use_schedule",
      startsOn: "2027-01-01",
      endsOn: null,
      scheduleId: "ws-summer",
      source: "manual",
    };
    const config: AvailabilityConfigV2 = { ...BASE_CONFIG, dateExceptions: [priorOpen] };
    const transition = buildFutureRegularTransition({
      config,
      name: "Autumn hours",
      startsOn: "2027-09-01",
      servicesFrom: "ws-default",
      newScheduleId: "ws-autumn",
      newExceptionId: "ex-autumn",
      newServiceRowId: () => `wss-${Math.random()}`,
    });
    expect(transition.weeklySchedules[0]).toEqual({
      id: "ws-autumn",
      name: "Autumn hours",
      isDefault: false,
    });
    expect(transition.dateExceptions).toHaveLength(2);
    expect(transition.dateExceptions[0]).toEqual({ ...priorOpen, endsOn: "2027-08-31" });
    expect(transition.dateExceptions[1]).toMatchObject({
      id: "ex-autumn",
      kind: "use_schedule",
      startsOn: "2027-09-01",
      endsOn: null,
      scheduleId: "ws-autumn",
    });
  });

  it("duplicates a schedule and counts live DateException references for delete guard", () => {
    const dup = duplicateWeeklySchedule(
      BASE_CONFIG,
      "ws-summer",
      "Summer copy",
      "ws-dup",
      () => "wss-dup-1"
    );
    expect(dup.schedule).toEqual({ id: "ws-dup", name: "Summer copy", isDefault: false });
    expect(dup.services).toHaveLength(1);
    expect(dup.services[0]?.rules?.bufferMinutes).toBe(10);

    const ex: DateException = {
      id: "ex-ref",
      kind: "use_schedule",
      startsOn: "2027-06-01",
      endsOn: "2027-08-31",
      scheduleId: "ws-summer",
      source: "manual",
    };
    expect(scheduleReferences([ex], "ws-summer")).toEqual([ex]);
    expect(scheduleReferences([{ ...ex, deletedAt: "2027-01-01T00:00:00Z" }], "ws-summer")).toEqual(
      []
    );
  });

  it("compares services across schedules", () => {
    const rows = compareSchedules(BASE_CONFIG, "svc-dinner", [DEFAULT_SCHEDULE, SUMMER_SCHEDULE]);
    expect(rows).toHaveLength(7);
    expect(rows[0]?.weekday).toBe(1);
    expect(rows[0]?.bySchedule["ws-default"]?.opensAt).toBe(1020);
    expect(rows[0]?.bySchedule["ws-summer"]?.opensAt).toBe(960);
  });
});

describe("exceptions-v2", () => {
  it("detects identical and partially overlapping exceptions, while allowing strict nesting", () => {
    const range: DateException = {
      id: "ex-summer",
      kind: "use_schedule",
      startsOn: "2027-06-01",
      endsOn: "2027-08-31",
      scheduleId: "ws-summer",
      source: "manual",
    };
    const nested: DateException = {
      id: "ex-jul4",
      kind: "closed",
      startsOn: "2027-07-04",
      endsOn: "2027-07-04",
      source: "holiday",
    };
    const crossing: DateException = {
      id: "ex-cross",
      kind: "use_schedule",
      startsOn: "2027-08-15",
      endsOn: "2027-09-15",
      scheduleId: "ws-summer",
      source: "manual",
    };
    expect(findConflictingException([range], nested)).toBeNull();
    expect(findConflictingException([range], crossing)?.id).toBe("ex-summer");
    expect(findConflictingException([nested], { ...nested, id: "ex-other" })?.id).toBe("ex-jul4");
  });

  it("builds atomic replace and trim alongside payloads for exception_conflict recovery", () => {
    const existing: DateException = {
      id: "ex-1",
      kind: "use_schedule",
      startsOn: "2027-06-01",
      endsOn: "2027-07-15",
      scheduleId: "ws-summer",
      source: "manual",
    };
    const incoming: DateException = {
      id: "ex-2",
      kind: "use_schedule",
      startsOn: "2027-07-01",
      endsOn: "2027-08-31",
      scheduleId: "ws-summer",
      source: "manual",
    };
    expect(buildReplaceExceptionAlongside(existing).removeExceptions).toEqual(["ex-1"]);
    const trimmed = buildTrimExceptionAlongside(existing, incoming);
    expect(trimmed?.upsertExceptions).toEqual([{ ...existing, endsOn: "2027-06-30" }]);
  });

  it("splits a bounded closed range when reopening a single date", () => {
    const range: DateException = {
      id: "ex-closed",
      kind: "closed",
      startsOn: "2027-07-01",
      endsOn: "2027-07-05",
      source: "manual",
      guestMessage: "Renovation",
    };
    const split = splitClosedRangeAroundDate(range, "2027-07-03", (suffix) => `ex-${suffix}`);
    expect(split).toEqual([
      { ...range, id: "ex-before", startsOn: "2027-07-01", endsOn: "2027-07-02" },
      { ...range, id: "ex-after", startsOn: "2027-07-04", endsOn: "2027-07-05" },
    ]);
  });

  it("identifies metadata-only pacingCap exceptions", () => {
    const pacingOnly: DateException = {
      id: "ex-pacing",
      kind: "different_hours",
      startsOn: "2027-07-01",
      endsOn: "2027-07-01",
      services: null,
      pacingCap: 12,
      source: "tonight",
    };
    expect(isMetadataOnlyException(pacingOnly)).toBe(true);
  });
});

describe("blocks-v2", () => {
  it("toggles excludedDates inline for skip/restore on repeating blocks", () => {
    const repeating: AvailabilityBlock = {
      id: "blk-rep",
      targetKind: "venue",
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
      repeatWeekdays: [1],
      excludedDates: [],
      window: null,
      source: "manual",
    };
    const skipped = toggleExcludedDate(repeating, "2027-01-04");
    expect(skipped.excludedDates).toEqual(["2027-01-04"]);
    const restored = toggleExcludedDate(skipped, "2027-01-04");
    expect(restored.excludedDates).toEqual([]);
  });

  it("counts live active tables belonging to a section", () => {
    const tables = [
      { id: "t1", sectionId: "sec-patio", isActive: true },
      { id: "t2", sectionId: "sec-patio", isActive: false },
      { id: "t3", sectionId: "sec-patio", isActive: true },
      { id: "t4", sectionId: "sec-bar", isActive: true },
    ];
    expect(countSectionTables(tables, "sec-patio")).toBe(2);
    expect(countSectionTables(tables, "sec-empty")).toBe(0);
  });

  it("detects same-target block conflicts while allowing cross-target blocks", () => {
    const patio: AvailabilityBlock = {
      id: "blk-patio",
      targetKind: "section",
      sectionId: "sec-patio",
      startsOn: "2027-06-01",
      endsOn: "2027-06-30",
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 1020, to: 1200 },
      source: "manual",
    };
    const overlapPatio: AvailabilityBlock = {
      ...patio,
      id: "blk-patio-2",
      window: { version: 1, from: 1140, to: 1320 },
    };
    const onlineChannel: AvailabilityBlock = {
      id: "blk-online",
      targetKind: "channel",
      channels: ["online"],
      startsOn: "2027-06-01",
      endsOn: "2027-06-30",
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 1020, to: 1200 },
      source: "pause",
    };
    expect(findConflictingBlock([patio], overlapPatio)?.id).toBe("blk-patio");
    expect(findConflictingBlock([patio], onlineChannel)).toBeNull();
    expect(blocksAffectingReservations(onlineChannel)).toBe(false);
    expect(blocksAffectingReservations(patio)).toBe(true);
  });

  it("finds active online pause block and detects broader closure", () => {
    const pause: AvailabilityBlock = {
      id: "blk-pause",
      targetKind: "channel",
      channels: ["online"],
      startsOn: "2027-06-01",
      endsOn: null,
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "pause",
    };
    expect(findActiveOnlinePauseBlock([pause], "2027-06-10")?.id).toBe("blk-pause");

    const closedDay: DateException = {
      id: "ex-closed",
      kind: "closed",
      startsOn: "2027-06-10",
      endsOn: "2027-06-10",
      source: "manual",
    };
    const tableBlock: AvailabilityBlock = {
      id: "blk-t1",
      targetKind: "table",
      tableIds: ["t1"],
      startsOn: "2027-06-10",
      endsOn: "2027-06-10",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    };
    expect(hasBroaderClosure([closedDay], [], tableBlock)).toBe(true);
  });
});

describe("regularServicesOn", () => {
  const row = (weeklyScheduleId: string, weekday: number, opensAt: number) => ({
    id: `${weeklyScheduleId}-${weekday}`,
    weeklyScheduleId,
    venueServiceId: "svc-dinner",
    weekday,
    opensAt,
    lastSeatingAt: 1260,
    closesAt: 1380,
    seating: { version: 1 as const, interval: 15 },
    bookingTypes: ["online" as const],
  });
  const config = {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [
      { id: "regular", name: "Regular", isDefault: true },
      { id: "summer", name: "Summer", isDefault: false },
    ],
    weeklyScheduleServices: [
      row("regular", 1, 1020),
      row("regular", 2, 1080),
      row("summer", 1, 960),
    ],
    dateExceptions: [
      {
        id: "use-summer",
        kind: "use_schedule" as const,
        startsOn: "2027-07-01",
        endsOn: null,
        scheduleId: "summer",
        source: "manual" as const,
      },
    ],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  };
  const opens = (date: string, c = config) =>
    regularServicesOn(c, { startsOn: date, endsOn: date }).services.map((s) => s.opensAt);

  it("reads the week in force on that date", () => {
    expect(opens("2027-06-28")).toEqual([1020]);
    expect(opens("2027-07-05")).toEqual([960]);
  });

  it("borrows another day's hours when that weekday runs nothing", () => {
    expect(opens("2027-07-06")).toEqual([960]);
    const runs = (date: string) => regularServicesOn(config, { startsOn: date, endsOn: date });
    expect(runs("2027-07-06").borrowed).toBe(true);
    expect(runs("2027-07-05").borrowed).toBe(false);
  });

  describe("follows the engine through nested exceptions (ADR-041)", () => {
    const special = (id: string, startsOn: string, endsOn: string, opensAt: number) => ({
      id,
      kind: "different_hours" as const,
      startsOn,
      endsOn,
      services: { version: 1 as const, services: [{ ...row("x", 1, opensAt) }] },
      source: "manual" as const,
    });
    const schedule = (id: string, scheduleId: string, endsOn: string) => ({
      id,
      kind: "use_schedule" as const,
      startsOn: "2027-07-01",
      endsOn,
      scheduleId,
      source: "manual" as const,
    });
    const withExceptions = (...dateExceptions: AvailabilityConfigV2["dateExceptions"]) =>
      ({ ...config, dateExceptions }) as typeof config;

    it("takes the shorter of two schedules that start on the same day", () => {
      const outer = schedule("outer", "regular", "2027-07-31");
      const inner = schedule("inner", "summer", "2027-07-05");
      expect(opens("2027-07-05", withExceptions(outer, inner))).toEqual([960]);
      expect(opens("2027-07-05", withExceptions(inner, outer))).toEqual([960]);
    });

    it("takes the hours of special hours around the date", () => {
      const around = special("around", "2027-07-01", "2027-07-31", 720);
      expect(opens("2027-07-05", withExceptions(around))).toEqual([720]);
    });

    it("does not spread one date's special hours over a longer range", () => {
      const oneDay = special("one-day", "2027-07-05", "2027-07-05", 720);
      const range = { startsOn: "2027-07-05", endsOn: "2027-07-12" };
      const { services } = regularServicesOn(withExceptions(oneDay), range);
      expect(services.map((s) => s.opensAt)).toEqual([1020]);
    });

    it("skips a schedule that was archived", () => {
      const c = withExceptions(schedule("use-summer", "summer", "2027-07-31"));
      const weeklySchedules = c.weeklySchedules.map((s) =>
        s.id === "summer" ? { ...s, archivedAt: "2027-01-01T00:00:00Z" } : s
      );
      expect(opens("2027-07-05", { ...c, weeklySchedules })).toEqual([1020]);
    });

    it("leaves out the exception being edited", () => {
      const edited = special("edited", "2027-07-05", "2027-07-05", 720);
      const hours = regularServicesOn(
        withExceptions(edited),
        { startsOn: "2027-07-05", endsOn: "2027-07-05" },
        "edited"
      );
      expect(hours.services.map((s) => s.opensAt)).toEqual([1020]);
    });
  });

  it("leaves out an archived service", () => {
    const archived = {
      ...config,
      venueServices: [{ ...config.venueServices[0]!, archivedAt: "2027-01-01T00:00:00Z" }],
    };
    expect(opens("2027-07-05", archived)).toEqual([]);
  });
});

describe("groupServiceDays", () => {
  const row = (weekday: number, over: object = {}) =>
    ({
      id: `r${weekday}`,
      weeklyScheduleId: "ws",
      venueServiceId: "svc",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1290,
      closesAt: 1380,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online"],
      ...over,
    }) as WeeklyScheduleService;
  const weekdaysOf = (rows: readonly WeeklyScheduleService[]) =>
    groupServiceDays(Object.fromEntries(rows.map((r) => [r.weekday, r]))).map((g) => [
      g.weekdays,
      g.service !== null,
    ]);

  it("joins equal days from Monday to Sunday and puts days without service last", () => {
    expect(weekdaysOf([row(0), row(1), row(3, { closesAt: 1410 }), row(5)])).toEqual([
      [[1, 5, 0], true],
      [[3], true],
      [[2, 4, 6], false],
    ]);
  });

  it("keeps days apart when only their rules differ, whatever order the keys come in", () => {
    const a = { version: 1, bufferMinutes: 15, pacing: { covers: 20, windowMinutes: 30 } };
    const same = { pacing: { windowMinutes: 30, covers: 20 }, bufferMinutes: 15, version: 1 };
    expect(
      weekdaysOf([row(1, { rules: a }), row(2, { rules: same }), row(3, { rules: { version: 1 } })])
    ).toEqual([
      [[1, 2], true],
      [[3], true],
      [[4, 5, 6, 0], false],
    ]);
  });
});
