import {
  addDays,
  expandSectionBlocks,
  localDateTimeOf,
  resolveDaySummaryV2,
} from "@mbe/availability";
import {
  MAX_NUDGES_PER_SERVICE,
  NUDGE_SIGNALS,
  type AvailabilityConfigV2,
  type NudgeSignal,
  type PreServiceNudge,
  type PreServiceNudgeAction,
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
  readonly id?: string;
  readonly startTime: string;
  readonly partySize: number;
  readonly status: string;
  readonly guest: { readonly tags: readonly string[] | null } | null;
}

export interface NudgeInputs {
  readonly now: Date;
  readonly timezone: string;
  readonly config: AvailabilityConfigV2;
  /** The upcoming service day's bookings, every service; only the upcoming one's are counted. */
  readonly reservations: readonly NudgeReservation[];
  /** Menu items currently marked sold out. */
  readonly soldOutItemCount: number;
  /** First active menu containing a sold-out item, when known, for direct 1-tap navigation. */
  readonly soldOutMenuId?: string | null;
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
  const snapshot = {
    timezone: inputs.timezone,
    config: {
      ...inputs.config,
      availabilityBlocks: expandSectionBlocks(inputs.config.availabilityBlocks, new Map()),
    },
    sectionMembership: new Map(),
  };
  const local = localDateTimeOf(inputs.now, inputs.timezone);
  const today = resolveDaySummaryV2(snapshot, local.date).services;
  const yesterday = resolveDaySummaryV2(snapshot, addDays(local.date, -1)).services;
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

/** Whether a booking starts inside the service's window on `date`, which may run past midnight. */
function startsDuring(
  service: Service,
  date: string,
  tz: string,
  reservation: NudgeReservation
): boolean {
  const local = localDateTimeOf(new Date(reservation.startTime), tz);
  const minute = local.date > date ? local.minute + MINUTES_PER_DAY : local.minute;
  return service.opensAt <= minute && minute < service.closesAt;
}

/** Covers over the service's pacing cap in its worst window; 0 with no pacing rule. */
function coversOverPacing(service: Service, booked: readonly NudgeReservation[], tz: string) {
  const { pacing } = service;
  if (!pacing) return 0;
  const seated = booked.map((r) => {
    const local = localDateTimeOf(new Date(r.startTime), tz);
    // A minute below opensAt is past midnight: `booked` holds only this service's bookings.
    const minute = local.minute < service.opensAt ? local.minute + MINUTES_PER_DAY : local.minute;
    return { minute, partySize: r.partySize };
  });
  // A sliding window, as the booking engine applies it: the fullest one starts at a booking.
  const perWindow = seated.map(({ minute: from }) =>
    seated
      .filter(({ minute }) => minute >= from && minute < from + pacing.windowMinutes)
      .reduce((covers, r) => covers + r.partySize, 0)
  );
  return Math.max(0, ...perWindow.map((covers) => covers - pacing.covers));
}

const isVip = (r: NudgeReservation) =>
  (r.guest?.tags ?? []).some((t) => t.toLowerCase() === VIP_TAG);

function actionFor(
  signal: NudgeSignal,
  firstVipId: string | undefined,
  soldOutMenuId: string | null | undefined
): PreServiceNudgeAction {
  switch (signal) {
    case "overbooking":
      return { kind: "pause_online_booking", path: "/availability?pause=1" };
    case "vip_arrivals":
      return {
        kind: "view_vip_arrivals",
        path: firstVipId ? `/timeline?selected=${encodeURIComponent(firstVipId)}` : "/briefing",
      };
    case "eighty_sixed_items":
      return {
        kind: "open_menu_items",
        path: soldOutMenuId ? `/menus/${encodeURIComponent(soldOutMenuId)}` : "/menus",
      };
  }
}

export function computePreServiceNudges(inputs: NudgeInputs): NudgeResult {
  const upcoming = upcomingService(inputs);
  if (!upcoming) return NONE;
  const serviceKey = `${upcoming.date}:${upcoming.service.venueServiceId}`;
  const booked = inputs.reservations.filter(
    (r) =>
      !INACTIVE_STATUSES.has(r.status) &&
      startsDuring(upcoming.service, upcoming.date, inputs.timezone, r)
  );
  const vips = booked.filter(isVip);
  const counts: Record<NudgeSignal, number> = {
    overbooking: coversOverPacing(upcoming.service, booked, inputs.timezone),
    vip_arrivals: vips.length,
    eighty_sixed_items: inputs.soldOutItemCount,
  };
  const firstVipId = vips.find((r) => Boolean(r.id))?.id;
  const nudges = NUDGE_SIGNALS.filter(
    (signal) =>
      counts[signal] > 0 && !inputs.suppressed.has(signal) && !inputs.dismissed.has(signal)
  )
    .map((signal) => ({
      signal,
      serviceKey,
      count: counts[signal],
      action: actionFor(signal, firstVipId, inputs.soldOutMenuId),
    }))
    .slice(0, MAX_NUDGES_PER_SERVICE);
  return { serviceKey, nudges };
}
