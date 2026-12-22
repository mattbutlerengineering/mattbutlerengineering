/**
 * Engine vocabulary — shared date, weekday, resolved-day, and layer types
 * for the ADR-041 folded V2 availability engine. Pure data; no I/O.
 *
 * See docs/features/availability-config-fold/architecture.md and ADR-029 (service day).
 */

import type {
  ClosureTargetKind,
  DurationRule,
  PartyRange,
  WeeklyScheduleService,
} from "@mbe/types";

/** Venue-local civil date "YYYY-MM-DD". Never an instant. */
export type ServiceDate = string;

/** A service as the engine resolves it for a day: a stored row, or one from different_hours. */
export interface ResolvedService extends Pick<
  WeeklyScheduleService,
  "venueServiceId" | "opensAt" | "lastSeatingAt" | "closesAt" | "seating" | "bookingTypes"
> {
  name: string;
  /** This service's own pacing cap (covers per window); the venue cap and Tonight still apply. */
  pacing?: { covers: number; windowMinutes: number };
  /** Minutes a table stays empty after a booking of this service ends; absent means 0. */
  bufferMinutes?: number;
  /** Per-service party size bounds tightening `Venue.settings.maxPartySize` (#12842). */
  partyRange?: PartyRange;
  /** Per-service turn-time rules overriding `Venue.settings.durationRules` for bookings starting in this service (#12842). */
  durationRules?: DurationRule[];
}

export interface BookingOpen {
  online: boolean;
  phone: boolean;
  waitlist: boolean;
}

export interface ResolvedClosure {
  ruleId: string;
  targetKind: ClosureTargetKind;
  from: number;
  to: number;
  venueServiceId?: string;
  bookingTypes?: ("online" | "phone" | "waitlist")[];
  tableIds?: string[];
  sectionId?: string;
}

export type LayerKind =
  "schedule" | "closure" | "special_hours" | "skip" | "tonight" | "use_schedule";

export interface ResolvedDaySummary {
  serviceDate: ServiceDate;
  scheduleId: string | null;
  services: ResolvedService[];
  closures: ResolvedClosure[];
  bookingOpen: BookingOpen;
  pacingCovers?: number;
  guestMessage?: string;
}

export interface Layer {
  kind: LayerKind;
  id: string;
  label: string;
  effect: string;
  removalResult: ResolvedDaySummary;
}

export interface ResolvedDay extends ResolvedDaySummary {
  explanation: Layer[];
}

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export const MINUTES_PER_DAY = 1440;

/** Full service-day window (0..2880 minutes past local midnight). */
export const WHOLE_DAY = { from: 0, to: 2880 } as const;

/** Short human summary of a day's service hours (en-US fallback prose). */
export function hoursEffect(
  services: readonly { name: string; opensAt: number; closesAt: number }[],
  formatMinute: (minute: number) => string
): string {
  if (services.length === 0) return "Closed";
  return services
    .map((s) => `${s.name} ${formatMinute(s.opensAt)}–${formatMinute(s.closesAt)}`)
    .join(", ");
}
