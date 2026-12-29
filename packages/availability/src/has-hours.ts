import type { AvailabilityConfigV2 } from "@mbe/types";
import { resolveDaySummaryV2 } from "./resolve-day-v2.js";

/**
 * Whether the venue runs a service on `date`, before blocks are laid over it: false on a weekday
 * it never opens and on a date an exception closes. "Reopens" needs this, as the day after a
 * closure may be one the venue never opens (#14836).
 */
export function hasHoursOn(config: AvailabilityConfigV2, date: string): boolean {
  // Hours are service-day minutes, so the zone does not decide whether a date has some.
  const day = { timezone: "UTC", config: { ...config, availabilityBlocks: [] } };
  return resolveDaySummaryV2(day, date).services.length > 0;
}
