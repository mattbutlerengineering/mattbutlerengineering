import { addDays, blockCoversDate } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  HolidayDecision,
} from "@mbe/types";
import { holidaysIn, type Holiday, type HolidayCountry } from "./holidays.js";

/** How far ahead the panel looks (PRD 1: twelve months), and the range its decisions are read for. */
export const HOLIDAY_HORIZON_DAYS = 365;

/** What a holiday line shows. Not the wire `HolidayDecision`: this also reads the config's rows. */
export type HolidayState =
  | { readonly kind: "undecided" }
  | { readonly kind: "closed"; readonly ruleId: string }
  | { readonly kind: "openAsUsual" }
  | { readonly kind: "specialHours"; readonly ruleId: string }
  /** A rule this flow does not own covers the date. */
  | { readonly kind: "other" };

export interface DecidedHoliday extends Holiday {
  readonly state: HolidayState;
}

function exceptionCovers(ex: DateException, date: string): boolean {
  return (
    ex.deletedAt == null &&
    ex.source !== "tonight" &&
    ex.startsOn <= date &&
    (ex.endsOn == null || ex.endsOn >= date)
  );
}

function isOneDateException(ex: DateException, date: string): boolean {
  return ex.startsOn === date && ex.endsOn === date;
}

function classify(
  exceptions: readonly DateException[],
  blocks: readonly AvailabilityBlock[],
  decided: ReadonlySet<string>,
  date: string
): HolidayState {
  const coveringEx = exceptions.filter((ex) => exceptionCovers(ex, date));
  const coveringBlocks = blocks.filter(
    (b) => b.deletedAt == null && b.source !== "tonight" && blockCoversDate(b, date)
  );

  const closedEx = coveringEx.find((ex) => ex.kind === "closed" && isOneDateException(ex, date));
  if (closedEx) return { kind: "closed", ruleId: closedEx.id };

  const closedBlock = coveringBlocks.find(
    (b) =>
      b.targetKind === "venue" &&
      b.window == null &&
      b.startsOn === date &&
      b.endsOn === date &&
      (b.repeatWeekdays?.length ?? 0) === 0
  );
  if (closedBlock) return { kind: "closed", ruleId: closedBlock.id };

  const special = coveringEx.find(
    (ex) => ex.kind === "different_hours" && isOneDateException(ex, date)
  );
  if (special) return { kind: "specialHours", ruleId: special.id };

  // A covering exception or block outranks the open mark: the mark never reopens a shut day.
  if (coveringEx.length > 0 || coveringBlocks.length > 0) return { kind: "other" };
  return decided.has(date) ? { kind: "openAsUsual" } : { kind: "undecided" };
}

/**
 * Every holiday from `today` (inclusive) to `HOLIDAY_HORIZON_DAYS` later, in date order, each with
 * what the venue has decided: from its V2 date exceptions / blocks and from its open-as-usual
 * decisions.
 */
export function holidayStates(
  country: HolidayCountry,
  today: string,
  config: Pick<AvailabilityConfigV2, "dateExceptions" | "availabilityBlocks">,
  decisions: readonly HolidayDecision[]
): DecidedHoliday[] {
  const end = addDays(today, HOLIDAY_HORIZON_DAYS);
  const year = Number(today.slice(0, 4));
  const decided = new Set(decisions.map((d) => d.serviceDate));
  return [...holidaysIn(country, year), ...holidaysIn(country, year + 1)]
    .filter((h) => h.date >= today && h.date <= end)
    .map((h) => ({
      ...h,
      state: classify(config.dateExceptions, config.availabilityBlocks, decided, h.date),
    }));
}
