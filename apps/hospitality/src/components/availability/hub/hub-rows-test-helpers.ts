import { expect } from "vitest";
import { validateConfigV2 } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import type { VenueFormat } from "../../../hooks/useVenueFormat.js";
import { defaultT } from "../../../i18n/default-t.js";
import { formatCalendarDate, formatLocalTime } from "../../../utils/format.js";
import { hubRows, type HubRowsInput } from "./hub-rows.js";
import type { HubTextContext } from "./hub-text.js";

export const TEXT: HubTextContext = {
  t: defaultT,
  format: {
    locale: "en-US",
    formatCalendarDate: (date: string, options: Intl.DateTimeFormatOptions) =>
      formatCalendarDate(date, options, "en-US"),
    formatLocalTime: (hhmm: string) => formatLocalTime(hhmm, "en-US"),
  } as VenueFormat,
};

const TIMEZONE = "America/Los_Angeles";
const SEATING = { version: 1, interval: 15 } as const;
const BOOKING_TYPES: ("online" | "phone")[] = ["online", "phone"];
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** A Thursday. */
export const TODAY = "2026-11-12";
/** 10:00 AM, before Dinner opens. */
const NOW = 600;

export const dinnerRows = (
  weeklyScheduleId: string,
  closesAt = 1320,
  weekdays: readonly number[] = EVERY_DAY
): WeeklyScheduleService[] =>
  weekdays.map((weekday) => ({
    id: `ss-${weeklyScheduleId}-${weekday}`,
    weeklyScheduleId,
    venueServiceId: "vs-dinner",
    weekday,
    opensAt: 1020,
    lastSeatingAt: closesAt - 60,
    closesAt,
    seating: SEATING,
    bookingTypes: BOOKING_TYPES,
  }));

const REGULAR: WeeklySchedule = { id: "regular", name: "Regular", isDefault: true };

export function seasonal(id: string, name: string, startsOn?: string, endsOn?: string | null) {
  const dateExceptions: DateException[] = startsOn
    ? [
        {
          id: `ex-${id}`,
          kind: "use_schedule",
          startsOn,
          endsOn: endsOn ?? null,
          scheduleId: id,
          source: "manual",
        },
      ]
    : [];
  return {
    weeklySchedules: [{ id, name, isDefault: false } satisfies WeeklySchedule],
    weeklyScheduleServices: dinnerRows(id, 1380),
    dateExceptions,
  };
}

interface Parts {
  readonly weeklySchedules?: readonly WeeklySchedule[];
  readonly weeklyScheduleServices?: readonly WeeklyScheduleService[];
  readonly dateExceptions?: readonly DateException[];
  readonly regularClosesAt?: number;
}

export function valid(config: AvailabilityConfigV2): AvailabilityConfigV2 {
  expect(validateConfigV2(config)).toEqual([]);
  return config;
}

export function venue(
  availabilityBlocks: AvailabilityBlock[] = [],
  dateExceptions: DateException[] = [],
  ...added: Parts[]
): AvailabilityConfigV2 {
  const closesAt = added.find((p) => p.regularClosesAt !== undefined)?.regularClosesAt;
  return valid({
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [REGULAR, ...added.flatMap((p) => p.weeklySchedules ?? [])],
    weeklyScheduleServices: [
      ...dinnerRows("regular", closesAt),
      ...added.flatMap((p) => p.weeklyScheduleServices ?? []),
    ],
    dateExceptions: [...dateExceptions, ...added.flatMap((p) => p.dateExceptions ?? [])],
    availabilityBlocks,
    availabilityBlockTables: [],
  });
}

export function lunchAndDinner(
  availabilityBlocks: AvailabilityBlock[] = [],
  dateExceptions: DateException[] = []
): AvailabilityConfigV2 {
  return valid({
    venueServices: [
      { id: "vs-lunch", name: "Lunch", position: 0 },
      { id: "vs-dinner", name: "Dinner", position: 1 },
    ],
    weeklySchedules: [REGULAR],
    weeklyScheduleServices: [
      ...EVERY_DAY.map((weekday): WeeklyScheduleService => ({
        id: `ss-regular-lunch-${weekday}`,
        weeklyScheduleId: "regular",
        venueServiceId: "vs-lunch",
        weekday,
        opensAt: 690,
        lastSeatingAt: 840,
        closesAt: 900,
        seating: SEATING,
        bookingTypes: BOOKING_TYPES,
      })),
      ...dinnerRows("regular"),
    ],
    dateExceptions,
    availabilityBlocks,
    availabilityBlockTables: [],
  });
}

export function input(
  config: AvailabilityConfigV2,
  rest: Partial<HubRowsInput> = {}
): HubRowsInput {
  return {
    state: { config, source: "rows" },
    settings: null,
    holidays: [],
    sectionNames: new Map([["sec-patio", "Patio"]]),
    timezone: TIMEZONE,
    today: TODAY,
    nowMinute: NOW,
    ...rest,
  };
}

export function rowsOf(config: AvailabilityConfigV2, rest: Partial<HubRowsInput> = {}) {
  const result = hubRows(input(config, rest));
  if (result.kind !== "rows") throw new Error("expected rows");
  return result.rows;
}

export const block = (
  id: string,
  rest: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {}
): AvailabilityBlock => ({
  id,
  targetKind: "venue",
  startsOn: TODAY,
  endsOn: TODAY,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  ...rest,
});

export const specialHours = (id: string, date: string, endsOn = date): DateException => ({
  id,
  kind: "different_hours",
  startsOn: date,
  endsOn,
  source: "manual",
  services: {
    version: 1,
    services: [
      {
        venueServiceId: "vs-dinner",
        opensAt: 960,
        lastSeatingAt: 1140,
        closesAt: 1200,
        seating: SEATING,
        bookingTypes: BOOKING_TYPES,
      },
    ],
  },
});

export const window = (from: number, to = 2880) => ({ version: 1 as const, from, to });

export const THURSDAYS: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {
  startsOn: "2026-11-01",
  endsOn: "2027-02-28",
  repeatWeekdays: [4],
};
