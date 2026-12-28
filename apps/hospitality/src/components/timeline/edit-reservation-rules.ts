import type { TFunction } from "i18next";

/**
 * The edit-reservation drawer's own field rules, as pure functions: the drawer's `register`
 * options and the form chat adapter both call them, so a chat patch gets the same verdict and
 * message as a hand edit. Each returns `true` when the value passes, else the message to show.
 */

/**
 * The end must be later than the start. `HH:mm` strings compare in clock order, except when the
 * end falls on the service's next calendar day (a past-midnight seating, ADR-029) — the caller
 * says so via `endIsNextDay`, since this pure function has no venue config to work it out itself.
 */
export function endTimeError(
  start: string,
  end: string,
  t: TFunction,
  endIsNextDay = false
): string | true {
  if (!end) return t("timeline.edit.timesRequired");
  if (!endIsNextDay && start >= end) return t("timeline.edit.endAfterStart");
  return true;
}

const DAY_MINUTES = 24 * 60;
const minutesOf = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The `HH:mm` end that keeps a stay as long as it was when its start moves. */
export function endForStart(start: string, original: { start: string; end: string }): string {
  const stay = minutesOf(original.end) - minutesOf(original.start) + DAY_MINUTES;
  const total = (minutesOf(start) + stay) % DAY_MINUTES;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** A bare positive integer: parseInt alone would accept "4.5" and "4abc" as 4. */
export function partySizeError(value: string, t: TFunction): string | true {
  if (!/^\d+$/.test(value)) return t("timeline.edit.partySizePositive");
  const parsed = parseInt(value, 10);
  if (isNaN(parsed) || parsed < 1) return t("timeline.edit.partySizePositive");
  return true;
}
