import {
  addDays,
  currentServiceDateV2,
  localDateTimeOf,
  resolveDaySummaryV2,
} from "@mbe/availability";
import { loadHours } from "./current-service-day.js";

const MINUTES_PER_DAY = 24 * 60;

/** The service day at this moment, and the minute of it. */
async function dayAt(venueId: string, now: Date) {
  const hours = await loadHours(venueId, now);
  if (!hours) return null;
  const serviceDate = currentServiceDateV2(hours, now);
  const local = localDateTimeOf(now, hours.timezone);
  // Past midnight the running service still counts its minutes from the day it opened.
  const minute =
    local.date === addDays(serviceDate, 1) ? local.minute + MINUTES_PER_DAY : local.minute;
  return { day: resolveDaySummaryV2(hours, serviceDate), minute };
}

/** The turn times of the service running at this moment, when it has its own (#14819). */
export async function runningTurnRules(venueId: string, now: Date) {
  const current = await dayAt(venueId, now);
  return current?.day.services.find(
    ({ opensAt, closesAt }) => opensAt <= current.minute && current.minute < closesAt
  )?.durationRules;
}

/**
 * Tables staff have paused at this moment, directly or with their section (#14412). Seating by
 * hand is never refused there, but nothing may suggest, quote or call a party to one.
 */
export async function pausedTableIds(venueId: string, now: Date): Promise<ReadonlySet<string>> {
  const current = await dayAt(venueId, now);
  if (!current) return new Set();
  const { day, minute } = current;
  return new Set(
    day.closures.flatMap((closure) =>
      closure.targetKind === "tables" && closure.from <= minute && minute < closure.to
        ? (closure.tableIds ?? [])
        : []
    )
  );
}
