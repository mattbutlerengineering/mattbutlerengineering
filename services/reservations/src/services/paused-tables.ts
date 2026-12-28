import {
  addDays,
  currentServiceDateV2,
  localDateTimeOf,
  resolveDaySummaryV2,
} from "@mbe/availability";
import { loadHours } from "./current-service-day.js";

const MINUTES_PER_DAY = 24 * 60;

/**
 * Tables staff have paused at this moment, directly or with their section (#14412). Seating by
 * hand is never refused there, but nothing may suggest, quote or call a party to one.
 */
export async function pausedTableIds(venueId: string, now: Date): Promise<ReadonlySet<string>> {
  const hours = await loadHours(venueId, now);
  if (!hours) return new Set();
  const serviceDate = currentServiceDateV2(hours, now);
  const local = localDateTimeOf(now, hours.timezone);
  // Past midnight the running service still counts its minutes from the day it opened.
  const minute =
    local.date === addDays(serviceDate, 1) ? local.minute + MINUTES_PER_DAY : local.minute;
  return new Set(
    resolveDaySummaryV2(hours, serviceDate).closures.flatMap((closure) =>
      closure.targetKind === "tables" && closure.from <= minute && minute < closure.to
        ? (closure.tableIds ?? [])
        : []
    )
  );
}
