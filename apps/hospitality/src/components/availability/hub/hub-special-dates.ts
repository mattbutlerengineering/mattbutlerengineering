import type { AvailabilityBlock, DateException } from "@mbe/types";
import type { HolidayState } from "../holiday-decisions.js";
import { nextDateOn } from "./rule-dates.js";

/** Hub row 3, special dates and holidays, as facts with no text (see `hub-rows.ts`). */

export interface HubSpecialDate {
  readonly ruleId: string;
  readonly kind: "closed" | "specialHours" | "useHours";
  readonly nextOn: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly weekdays: readonly number[] | null;
}

export interface SpecialDatesRow {
  readonly row: 3;
  readonly next: readonly HubSpecialDate[];
  readonly holidaysNotPlanned: number;
}

const SPECIAL_DATES_SHOWN = 2;

export function specialDatesRow(
  dateExceptions: readonly DateException[],
  availabilityBlocks: readonly AvailabilityBlock[],
  today: string,
  holidays: readonly { readonly state: HolidayState }[]
): SpecialDatesRow {
  const fromExceptions = dateExceptions.flatMap((ex): HubSpecialDate[] => {
    if (ex.deletedAt != null || ex.source === "tonight") return [];
    const kind: HubSpecialDate["kind"] =
      ex.kind === "closed" ? "closed" : ex.kind === "different_hours" ? "specialHours" : "useHours";
    const nextOn = nextDateOn(ex, today);
    if (nextOn === null) return [];
    return [
      {
        ruleId: ex.id,
        kind,
        nextOn,
        startsOn: ex.startsOn,
        endsOn: ex.endsOn ?? null,
        weekdays: null,
      },
    ];
  });
  const fromBlocks = availabilityBlocks.flatMap((b): HubSpecialDate[] => {
    if (
      b.deletedAt != null ||
      b.source === "tonight" ||
      b.targetKind !== "venue" ||
      b.window != null
    ) {
      return [];
    }
    const nextOn = nextDateOn(b, today);
    if (nextOn === null) return [];
    return [
      {
        ruleId: b.id,
        kind: "closed",
        nextOn,
        startsOn: b.startsOn,
        endsOn: b.endsOn ?? null,
        weekdays: b.repeatWeekdays?.length ? b.repeatWeekdays : null,
      },
    ];
  });
  const next = [...fromExceptions, ...fromBlocks].sort(
    (a, b) => a.nextOn.localeCompare(b.nextOn) || a.ruleId.localeCompare(b.ruleId)
  );
  return {
    row: 3,
    next: next.slice(0, SPECIAL_DATES_SHOWN),
    holidaysNotPlanned: holidays.filter((h) => h.state.kind === "undecided").length,
  };
}
