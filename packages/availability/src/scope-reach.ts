import { weekdayIndexOf } from "./civil-date.js";
import type { AvailabilityBlock, DateException } from "@mbe/types";

/**
 * The reach of a stored exception or block, shared by the reservations service
 * and the staff client. One copy, so predictions cannot drift.
 */

/** How far past its start an open-ended scope is settled, date by date. */
export const SCOPE_HORIZON_DAYS = 366;

/** Whether a DateException or AvailabilityBlock covers `date`. */
export function coversDate(
  rule:
    | Pick<DateException, "startsOn" | "endsOn" | "deletedAt" | "source" | "expiresAt">
    | Pick<
        AvailabilityBlock,
        | "startsOn"
        | "endsOn"
        | "deletedAt"
        | "source"
        | "expiresAt"
        | "repeatWeekdays"
        | "excludedDates"
      >,
  date: string
): boolean {
  if (rule.deletedAt != null) return false;
  if (rule.source === "tonight" || rule.expiresAt != null) return rule.startsOn === date;
  if (rule.startsOn > date || (rule.endsOn != null && date > rule.endsOn)) return false;
  if ("repeatWeekdays" in rule) {
    if (rule.repeatWeekdays.length > 0 && !rule.repeatWeekdays.includes(weekdayIndexOf(date))) {
      return false;
    }
    if (rule.excludedDates.includes(date)) return false;
  }
  return true;
}
