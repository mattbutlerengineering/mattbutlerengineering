import { currentServiceDateV2 } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";

/**
 * The service day "tonight" means right now (ADR-029). The rule is the engine's, shared with the
 * reservations service; this only adapts the dashboard's `(config, timeZone, now)` call shape.
 * Unlike `bookingMinuteOnServiceDay` in `tonight-blocks.ts`, which mirrors the engine's
 * instant-based `owningServiceDayV2` for calendar-date input.
 */
export function currentServiceDate(
  config: AvailabilityConfigV2,
  timeZone: string,
  now: Date
): string {
  return currentServiceDateV2({ timezone: timeZone, config }, now);
}
