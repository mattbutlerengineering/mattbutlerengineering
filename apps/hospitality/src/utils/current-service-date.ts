import { currentServiceDateV2 } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { minutesOfDayIn, serviceMinuteOf, venueDate } from "./service-day.js";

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

/** Where `now` falls in the running service day: its date, and the minute of it (1440+ is after midnight). */
export function serviceClock(
  config: AvailabilityConfigV2,
  timeZone: string,
  now: Date
): { readonly today: string; readonly minute: number } {
  // No venue zone yet: the browser's calendar day, as the helpers below read it.
  if (!timeZone) return { today: venueDate(now, timeZone), minute: minutesOfDayIn(now, timeZone) };
  const today = currentServiceDate(config, timeZone, now);
  return { today, minute: serviceMinuteOf(now, timeZone, today) };
}
