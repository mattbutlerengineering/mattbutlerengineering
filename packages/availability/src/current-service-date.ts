import { addDays } from "./civil-date.js";
import { localDateTimeOf } from "./instant.js";
import { resolveDaySummaryV2, type AvailabilitySnapshotV2 } from "./resolve-day-v2.js";
import { MINUTES_PER_DAY } from "./types.js";

/**
 * The service day "tonight" means right now (ADR-029): today's civil date when one of its
 * services is open, else yesterday's when its service runs past midnight and is still open,
 * else today's. A Fri 22:00-02:00 service at Sat 00:30 is still Friday's.
 */
export function currentServiceDateV2(snapshot: AvailabilitySnapshotV2, now: Date): string {
  const local = localDateTimeOf(now, snapshot.timezone);
  const isOpen = (date: string, minute: number): boolean =>
    resolveDaySummaryV2(snapshot, date).services.some(
      (s) => s.opensAt <= minute && minute < s.closesAt
    );
  if (isOpen(local.date, local.minute)) return local.date;
  const yesterday = addDays(local.date, -1);
  return isOpen(yesterday, local.minute + MINUTES_PER_DAY) ? yesterday : local.date;
}

/** How far back `lastServiceDateV2` looks for a day with services. */
const LAST_SERVICE_LOOKBACK_DAYS = 7;

/**
 * The service day a closing summary means: the one that last opened.
 */
export function lastServiceDateV2(snapshot: AvailabilitySnapshotV2, now: Date): string {
  const local = localDateTimeOf(now, snapshot.timezone);
  const opensAts = resolveDaySummaryV2(snapshot, local.date).services.map((s) => s.opensAt);
  if (opensAts.length > 0 && local.minute >= Math.min(...opensAts)) {
    return currentServiceDateV2(snapshot, now);
  }
  for (let back = 1; back <= LAST_SERVICE_LOOKBACK_DAYS; back += 1) {
    const date = addDays(local.date, -back);
    if (resolveDaySummaryV2(snapshot, date).services.length > 0) return date;
  }
  return addDays(local.date, -1);
}

export const currentServiceDate = currentServiceDateV2;
export const lastServiceDate = lastServiceDateV2;
