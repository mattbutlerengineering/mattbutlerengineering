import { addDays, localDateTimeOf, resolveDay } from "@mbe/availability";
import {
  MAX_NUDGES_PER_SERVICE,
  NUDGE_SIGNALS,
  type AvailabilityConfig,
  type NudgeSignal,
  type PreServiceNudge,
} from "@mbe/types";

/**
 * Pre-service nudges (#12054): three heads-ups computed on demand for the venue's next service,
 * only before it starts. Pure: the route fetches the data and the stored dismissals.
 */

const MINUTES_PER_DAY = 1440;
/** Bookings in these states take no seat, so they never count. */
const INACTIVE_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "NO_SHOW"]);
const VIP_TAG = "vip";

export interface NudgeReservation {
  readonly startTime: string;
  readonly partySize: number;
  readonly status: string;
  readonly guest: { readonly tags: readonly string[] | null } | null;
}

export interface NudgeInputs {
  readonly now: Date;
  readonly timezone: string;
  readonly config: AvailabilityConfig;
  /** The upcoming service day's bookings. */
  readonly reservations: readonly NudgeReservation[];
  /** Menu items currently marked sold out. */
  readonly soldOutItemCount: number;
  /** Signal types the venue stopped seeing after three dismissals in a row. */
  readonly suppressed: ReadonlySet<NudgeSignal>;
  /** Signal types already dismissed for this service. */
  readonly dismissed: ReadonlySet<NudgeSignal>;
}

export interface NudgeResult {
  /** `<date>:<venueServiceId>`; null when no service is upcoming or one is under way. */
  readonly serviceKey: string | null;
  readonly nudges: readonly PreServiceNudge[];
}

const NONE: NudgeResult = { serviceKey: null, nudges: [] };

/** The next service that has not opened today, or null while any service is open (or none is left). */
function upcomingService(inputs: NudgeInputs) {
  const snapshot = { timezone: inputs.timezone, config: inputs.config };
  const local = localDateTimeOf(inputs.now, inputs.timezone);
  const today = resolveDay(snapshot, local.date).services;
  const yesterday = resolveDay(snapshot, addDays(local.date, -1)).services;
  const open =
    today.some((s) => s.opensAt <= local.minute && local.minute < s.closesAt) ||
    yesterday.some((s) => local.minute + MINUTES_PER_DAY < s.closesAt);
  if (open) return null;
  const next = today
    .filter((s) => s.opensAt > local.minute)
    .sort((a, b) => a.opensAt - b.opensAt)[0];
  return next ? { date: local.date, service: next } : null;
}

type Service = NonNullable<ReturnType<typeof upcomingService>>["service"];

/** Covers over the service's pacing cap in its worst window; 0 with no pacing rule. */
function coversOverPacing(service: Service, booked: readonly NudgeReservation[], tz: string) {
  const { pacing } = service;
  if (!pacing) return 0;
  const perWindow = new Map<number, number>();
  for (const r of booked) {
    const minute = localDateTimeOf(new Date(r.startTime), tz).minute;
    const window = Math.floor((minute - service.opensAt) / pacing.windowMinutes);
    perWindow.set(window, (perWindow.get(window) ?? 0) + r.partySize);
  }
  return Math.max(0, ...[...perWindow.values()].map((covers) => covers - pacing.covers));
}

const isVip = (r: NudgeReservation) =>
  (r.guest?.tags ?? []).some((t) => t.toLowerCase() === VIP_TAG);

export function computePreServiceNudges(inputs: NudgeInputs): NudgeResult {
  const upcoming = upcomingService(inputs);
  if (!upcoming) return NONE;
  const serviceKey = `${upcoming.date}:${upcoming.service.venueServiceId}`;
  const booked = inputs.reservations.filter((r) => !INACTIVE_STATUSES.has(r.status));
  const counts: Record<NudgeSignal, number> = {
    overbooking: coversOverPacing(upcoming.service, booked, inputs.timezone),
    vip_arrivals: booked.filter(isVip).length,
    eighty_sixed_items: inputs.soldOutItemCount,
  };
  const nudges = NUDGE_SIGNALS.filter(
    (signal) =>
      counts[signal] > 0 && !inputs.suppressed.has(signal) && !inputs.dismissed.has(signal)
  )
    .map((signal) => ({ signal, serviceKey, count: counts[signal] }))
    .slice(0, MAX_NUDGES_PER_SERVICE);
  return { serviceKey, nudges };
}
