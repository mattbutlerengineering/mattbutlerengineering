// eslint-disable-next-line no-restricted-imports -- agent tools call reservation API on behalf of user
import type { createApiClient } from "@mbe/api-client";

/** Shared helper types and pure date helpers used across services and routes. */
export type ApiClient = ReturnType<typeof createApiClient>;

/** YYYY-MM-DD for `now` in `timeZone` (UTC when absent). */
export function todayIn(timeZone: string | undefined, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The venue-local YYYY-MM-DD of an ISO time, or undefined when it or the zone can't be read. */
export function localDateIn(iso: unknown, timeZone: string | undefined): string | undefined {
  if (typeof iso !== "string") return undefined;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return undefined;
  try {
    return todayIn(timeZone, instant);
  } catch {
    return undefined; // unknown time zone (RangeError)
  }
}
