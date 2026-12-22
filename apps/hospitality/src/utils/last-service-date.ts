import { lastServiceDateV2 } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";

/**
 * The service day a closing summary means: the one that last opened (ADR-029). The rule is the
 * engine's; this only adapts the dashboard's `(config, timeZone, now)` call shape.
 */
export function lastServiceDate(config: AvailabilityConfigV2, timeZone: string, now: Date): string {
  return lastServiceDateV2({ timezone: timeZone, config }, now);
}
