import { describe, expect, it } from "vitest";
import { validateConfigV2 } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  WeeklyScheduleService,
} from "@mbe/types";
import { dateAnswer } from "./date-answer.js";
import { lunchAndDinner } from "./hub-rows-test-helpers.js";

const TIMEZONE = "America/Los_Angeles";
const SEATING = { version: 1, interval: 15 } as const;
const BOOKING_TYPES: ("online" | "phone")[] = ["online", "phone"];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

const DEC_24 = "2026-12-24";
const NOV_12 = "2026-11-12";

const dinner = (opensAt: number, lastSeatingAt: number, closesAt: number) => ({
  venueServiceId: "vs-dinner",
  opensAt,
  lastSeatingAt,
  closesAt,
  seating: SEATING,
  bookingTypes: BOOKING_TYPES,
});

const dinnerRows = (
  weeklyScheduleId: string,
  opensAt: number,
  lastSeatingAt: number,
  closesAt: number
): WeeklyScheduleService[] =>
  EVERY_DAY.map((weekday) => ({
    id: `ss-${weeklyScheduleId}-${weekday}`,
    weeklyScheduleId,
    ...dinner(opensAt, lastSeatingAt, closesAt),
    weekday,
  }));

/**
 * Regular hours: Dinner 5:00 PM to 10:00 PM every day.
 * Winter hours (use_schedule Dec 1 to Feb 28): Dinner 5:00 PM to 9:00 PM.
 */
function venue(
  availabilityBlocks: AvailabilityBlock[] = [],
  dateExceptions: DateException[] = []
): AvailabilityConfigV2 {
  const config: AvailabilityConfigV2 = {
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [
      { id: "regular", name: "Regular hours", isDefault: true },
      { id: "winter", name: "Winter hours", isDefault: false },
    ],
    weeklyScheduleServices: [
      ...dinnerRows("regular", 1020, 1260, 1320),
      ...dinnerRows("winter", 1020, 1200, 1260),
    ],
    dateExceptions: [
      {
        id: "ex-winter",
        kind: "use_schedule",
        startsOn: "2026-12-01",
        endsOn: "2027-02-28",
        scheduleId: "winter",
        source: "manual",
      },
      ...dateExceptions,
    ],
    availabilityBlocks,
    availabilityBlockTables: [],
  };
  expect(validateConfigV2(config)).toEqual([]);
  return config;
}

const SPECIAL_DEC_24: DateException = {
  id: "r-special",
  kind: "different_hours",
  startsOn: DEC_24,
  endsOn: DEC_24,
  source: "manual",
  services: { version: 1, services: [dinner(960, 1140, 1200)] },
};

const CLOSED_FROM_SIX: AvailabilityBlock = {
  id: "r-closure",
  targetKind: "venue",
  startsOn: DEC_24,
  endsOn: DEC_24,
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 1080, to: 2880 },
  source: "manual",
};

const THURSDAYS_FROM_SIX_EXCLUDING_DEC_24: AvailabilityBlock = {
  id: "r-series",
  targetKind: "venue",
  startsOn: "2026-12-01",
  endsOn: "2027-02-28",
  repeatWeekdays: [4],
  excludedDates: [DEC_24],
  window: { version: 1, from: 1080, to: 2880 },
  source: "manual",
};

const TONIGHT_CLOSE_AT_EIGHT: DateException = {
  id: "r-tonight",
  kind: "different_hours",
  startsOn: NOV_12,
  endsOn: NOV_12,
  source: "tonight",
  services: { version: 1, services: [dinner(1020, 1140, 1200)] },
};

const REGULAR = { kind: "regular", scheduleId: "regular", name: "Regular hours" };
const WINTER = { kind: "seasonal", scheduleId: "winter", name: "Winter hours" };

describe("dateAnswer", () => {
  it("names regular hours, with nothing beneath, when they alone cover the date", () => {
    expect(dateAnswer(venue(), TIMEZONE, NOV_12)).toEqual({
      date: NOV_12,
      services: [{ name: "Dinner", opensAt: 1020, closesAt: 1320 }],
      closedBand: null,
      deciding: REGULAR,
      beneath: null,
      hubRow: 1,
    });
  });

  it("names seasonal hours over regular hours via use_schedule exception", () => {
    const answer = dateAnswer(venue(), TIMEZONE, "2026-12-10");
    expect(answer).toMatchObject({
      deciding: { kind: "useHours", ruleId: "ex-winter" },
      beneath: REGULAR,
      hubRow: 3,
    });
    expect(answer?.services).toEqual([{ name: "Dinner", opensAt: 1020, closesAt: 1260 }]);
  });

  it("names a date exception over seasonal hours", () => {
    const answer = dateAnswer(venue([], [SPECIAL_DEC_24]), TIMEZONE, DEC_24);
    expect(answer).toMatchObject({
      deciding: { kind: "special", ruleId: "r-special" },
      beneath: REGULAR,
      hubRow: 3,
      closedBand: null,
    });
    expect(answer?.services).toEqual([{ name: "Dinner", opensAt: 960, closesAt: 1200 }]);
  });

  it("names a closure from a time over a date exception", () => {
    expect(dateAnswer(venue([CLOSED_FROM_SIX], [SPECIAL_DEC_24]), TIMEZONE, DEC_24)).toEqual({
      date: DEC_24,
      services: [{ name: "Dinner", opensAt: 960, closesAt: 1200 }],
      closedBand: { from: 1080, to: 2880 },
      deciding: { kind: "closure", ruleId: "r-closure" },
      beneath: { kind: "special", ruleId: "r-special" },
      hubRow: 4,
    });
  });

  it("skips an excluded date on a repeating block", () => {
    const config = venue([THURSDAYS_FROM_SIX_EXCLUDING_DEC_24]);
    expect(dateAnswer(config, TIMEZONE, DEC_24)).toMatchObject({
      deciding: { kind: "useHours", ruleId: "ex-winter" },
      hubRow: 3,
      closedBand: null,
    });
    expect(dateAnswer(config, TIMEZONE, "2026-12-17")).toMatchObject({
      deciding: { kind: "closure", ruleId: "r-series" },
      hubRow: 4,
    });
  });

  it("names a tonight change over the hours it changes", () => {
    const answer = dateAnswer(venue([], [TONIGHT_CLOSE_AT_EIGHT]), TIMEZONE, NOV_12);
    expect(answer).toMatchObject({
      deciding: { kind: "tonight", ruleId: "r-tonight" },
      beneath: REGULAR,
      hubRow: 4,
    });
    expect(answer?.services).toEqual([{ name: "Dinner", opensAt: 1020, closesAt: 1200 }]);
  });

  it("returns regular hours when no exception overrides winter name", () => {
    expect(dateAnswer(venue(), TIMEZONE, "2025-12-01")).toMatchObject({
      services: [{ name: "Dinner", opensAt: 1020, closesAt: 1320 }],
      closedBand: null,
      deciding: REGULAR,
      hubRow: 1,
    });
    expect(WINTER.kind).toBe("seasonal");
  });

  it.each(["", "not-a-date", "12/24/2026", "2026-02-30", "2026-13-01"])(
    "returns null for the invalid date %j",
    (date) => {
      expect(dateAnswer(venue(), TIMEZONE, date)).toBeNull();
    }
  );
});

const closure = (
  id: string,
  rest: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {}
): AvailabilityBlock => ({
  id,
  targetKind: "venue",
  startsOn: NOV_12,
  endsOn: NOV_12,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  ...rest,
});

describe("dateAnswer: venue and service closures", () => {
  it("names a closure when two whole-day venue closures overlap", () => {
    const config: AvailabilityConfigV2 = {
      ...venue(),
      availabilityBlocks: [closure("r-first"), closure("r-second")],
    };
    expect(dateAnswer(config, TIMEZONE, NOV_12)).toMatchObject({
      services: [],
      closedBand: { from: 0, to: 2880 },
      hubRow: 4,
    });
  });

  it("reports separate closed bands apart from the deciding rule's own", () => {
    const early = closure("r-early", { window: { version: 1, from: 1050, to: 1080 } });
    const late = closure("r-late", { window: { version: 1, from: 1200, to: 2880 } });
    const answer = dateAnswer(venue([early, late]), TIMEZONE, NOV_12);
    expect(answer?.closedBand).toBeTruthy();
    expect(answer?.otherClosedBands).toHaveLength(1);
    expect(answer?.hubRow).toBe(4);
  });

  it("reports a service closure band inside a day with lunch and dinner", () => {
    const dinnerBlock: AvailabilityBlock = {
      id: "r-dinner",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: DEC_24,
      endsOn: DEC_24,
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 1080, to: 2880 },
      source: "manual",
    };
    const config = lunchAndDinner([dinnerBlock]);
    const answer = dateAnswer(config, TIMEZONE, DEC_24);
    expect(answer?.services).toEqual([
      { name: "Lunch", opensAt: 690, closesAt: 900 },
      { name: "Dinner", opensAt: 1020, closesAt: 1320, closed: [{ from: 1080, to: 1320 }] },
    ]);
    expect(answer?.closedBand).toBeNull();
    expect(answer?.hubRow).toBe(4);
  });

  it("drops a service closed across its whole window by two closures", () => {
    const first: AvailabilityBlock = {
      id: "r-first",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: DEC_24,
      endsOn: DEC_24,
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 960, to: 1140 },
      source: "manual",
    };
    const second: AvailabilityBlock = {
      id: "r-second",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: DEC_24,
      endsOn: DEC_24,
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 1140, to: 2880 },
      source: "manual",
    };
    const config = lunchAndDinner([first, second]);
    expect(dateAnswer(config, TIMEZONE, DEC_24)).toMatchObject({
      services: [{ name: "Lunch", opensAt: 690, closesAt: 900 }],
      closedBand: null,
      hubRow: 4,
    });
  });

  it("merges adjacent venue-wide closures into one band", () => {
    const first = closure("r-first", { window: { version: 1, from: 960, to: 1140 } });
    const second = closure("r-second", { window: { version: 1, from: 1140, to: 2880 } });
    const answer = dateAnswer(venue([first, second]), TIMEZONE, NOV_12);
    expect(answer).toMatchObject({ closedBand: { from: 960, to: 2880 }, hubRow: 4 });
    expect(answer).not.toHaveProperty("otherClosedBands");
  });
});
