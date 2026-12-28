import type { AvailabilityDaySummary } from "@mbe/types";

const MINUTES_PER_DAY = 24 * 60;

/** A whole-day closure is stored as 0 to two days of minutes (ADR-029). */
export function isWholeDay(closure: { readonly from: number; readonly to: number }): boolean {
  return closure.from === 0 && closure.to >= 2 * MINUTES_PER_DAY;
}

/** The venue is shut for the whole day: no service runs, or a closure covers all of it. */
export function isClosedDay(day: AvailabilityDaySummary): boolean {
  return (
    day.label === "Closed" || day.closures.some((c) => c.targetKind === "venue" && isWholeDay(c))
  );
}
