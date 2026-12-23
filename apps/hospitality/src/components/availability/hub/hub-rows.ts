import type { AvailabilityConfigV2, AvailabilityConfigV2State, VenueSettings } from "@mbe/types";
import { bookingRulesOf, type BookingRulesValues } from "../booking-rules.js";
import type { HolidayState } from "../holiday-decisions.js";
import {
  regularWeekLine,
  upcomingRegularWeek,
  type RegularWeekLineService,
} from "../regular-week-line.js";
import type { DateAnswerHubRow } from "./date-answer.js";
import { closuresRow, type ClosuresRow } from "./hub-closures.js";
import { specialDatesRow, type SpecialDatesRow } from "./hub-special-dates.js";

export type ScheduleUsage =
  | { readonly kind: "unused" }
  | { readonly kind: "rules"; readonly count: number }
  | {
      readonly kind: "periods";
      readonly periods: readonly {
        readonly weekdays: readonly number[];
        readonly startsOn: string | null;
        readonly endsOn: string | null;
      }[];
    };

export interface HubRowsInput {
  readonly state: Pick<AvailabilityConfigV2State, "config" | "source">;
  readonly settings: VenueSettings | null | undefined;
  readonly holidays: readonly { readonly state: HolidayState }[];
  readonly sectionNames: ReadonlyMap<string, string>;
  readonly timezone: string;
  readonly today: string;
  readonly nowMinute: number;
}

export interface RegularHoursRow {
  readonly row: 1;
  readonly services: readonly RegularWeekLineService[];
  readonly upcoming: {
    readonly startsOn: string;
    readonly endsOn: string | null;
    readonly services: readonly RegularWeekLineService[];
  } | null;
}

export interface SeasonalHoursSet {
  readonly scheduleId: string;
  readonly name: string;
  readonly usage: ScheduleUsage;
}

export interface SeasonalHoursRow {
  readonly row: 2;
  readonly sets: readonly SeasonalHoursSet[];
  readonly more: number;
}

export interface BookingRulesRow {
  readonly row: 5;
  readonly rules: BookingRulesValues | null;
}

type HubRowNumber = DateAnswerHubRow | 5;
type Numbered<N extends HubRowNumber, Row extends { readonly row: N }> = Row;

export type HubRowModels = readonly [
  Numbered<1, RegularHoursRow>,
  Numbered<2, SeasonalHoursRow>,
  Numbered<3, SpecialDatesRow>,
  Numbered<4, ClosuresRow>,
  Numbered<5, BookingRulesRow>,
];

export type HubRows =
  { readonly kind: "emptyVenue" } | { readonly kind: "rows"; readonly rows: HubRowModels };

const SEASONAL_SETS_SHOWN = 3;

function regularHoursRow(config: AvailabilityConfigV2, today: string): RegularHoursRow {
  const upcoming = upcomingRegularWeek(config, today);
  return {
    row: 1,
    services: regularWeekLine(config, today).services,
    upcoming: upcoming && {
      startsOn: upcoming.startsOn,
      endsOn: upcoming.endsOn,
      services: upcoming.line.services,
    },
  };
}

function scheduleUsageV2(config: AvailabilityConfigV2, scheduleId: string): ScheduleUsage {
  const refs = config.dateExceptions.filter(
    (ex) => !ex.deletedAt && ex.kind === "use_schedule" && ex.scheduleId === scheduleId
  );
  if (refs.length === 0) return { kind: "unused" };
  return {
    kind: "periods",
    periods: refs.map((ex) => ({
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      startsOn: ex.startsOn,
      endsOn: ex.endsOn ?? null,
    })),
  };
}

function seasonalHoursRow(config: AvailabilityConfigV2): SeasonalHoursRow {
  const sets = config.weeklySchedules
    .filter((s) => !s.isDefault && !s.archivedAt)
    .map((s) => ({ scheduleId: s.id, name: s.name, usage: scheduleUsageV2(config, s.id) }));
  return {
    row: 2,
    sets: sets.slice(0, SEASONAL_SETS_SHOWN),
    more: Math.max(0, sets.length - SEASONAL_SETS_SHOWN),
  };
}

function bookingRulesRow(settings: HubRowsInput["settings"]): BookingRulesRow {
  const rules = bookingRulesOf(settings);
  const anySet = Object.values(rules).some((value) => value !== null);
  return { row: 5, rules: anySet ? rules : null };
}

export function hubRows(input: HubRowsInput): HubRows {
  const { config, source } = input.state;
  if (source === "empty") return { kind: "emptyVenue" };
  const { sectionNames, timezone, today, nowMinute } = input;
  return {
    kind: "rows",
    rows: [
      regularHoursRow(config, today),
      seasonalHoursRow(config),
      specialDatesRow(config.dateExceptions, config.availabilityBlocks, today, input.holidays),
      closuresRow({ config, sectionNames, timezone, today, nowMinute }),
      bookingRulesRow(input.settings),
    ],
  };
}
