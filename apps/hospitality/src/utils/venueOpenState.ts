import type { AvailabilityDaySummary, DaySchedule, OperatingHours } from "@mbe/types";
import { isClosedDay } from "./closed-day.js";
import { serviceMinuteOf, venueWallClock } from "./service-day.js";
import { hasOperatingHours } from "../components/booking-widget/hasOperatingHours.js";

export type Weekday = keyof OperatingHours; // "monday" … "sunday"
/** Venue-local wall-clock, validated "HH:MM" (00:00–23:59). */
export type LocalTime = string;

export type VenueOpenState =
  | { readonly state: "open"; readonly closesAt: LocalTime }
  | { readonly state: "opening-soon"; readonly opensAt: LocalTime }
  | {
      readonly state: "closed";
      readonly opensAt: LocalTime;
      /** `null` = later today. */
      readonly opensOn: Weekday | null;
    }
  /** Closed for the rest of the day by a change to it; when it next opens is not known here. */
  | { readonly state: "closed"; readonly opensAt: null; readonly opensOn: null }
  | { readonly state: "unset" };

export interface DeriveVenueOpenStateInput {
  readonly operatingHours: OperatingHours | null | undefined;
  readonly ianaTimezone: string | null | undefined;
  readonly now: Date;
  /** Lead window for `opening-soon`, inclusive. @default 60 */
  readonly openingSoonMinutes?: number;
}

/** Ordered so that `Intl`'s long weekday name, lower-cased, indexes it. */
const WEEKDAYS: readonly Weekday[] = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

const DAYS_PER_WEEK = WEEKDAYS.length;
const MINUTES_PER_DAY = 24 * 60;
const DEFAULT_OPENING_SOON_MINUTES = 60;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const UNSET: VenueOpenState = { state: "unset" };

/** One day's usable trading window, in venue-local minutes. */
interface DayWindow {
  readonly open: number;
  readonly close: number;
  readonly overnight: boolean;
  readonly opensAt: LocalTime;
  readonly closesAt: LocalTime;
}

interface VenueDay {
  readonly weekday: Weekday;
  readonly window: DayWindow | null;
}

interface VenueClock {
  /** Index into `WEEKDAYS`. */
  readonly day: number;
  /** Minutes since venue-local midnight. */
  readonly nowMin: number;
}

/**
 * Read the venue-local weekday and minute of `now` in `timeZone`.
 * `null` when the runtime cannot resolve the zone (`RangeError`) or the weekday is unknown.
 */
function readVenueClock(timeZone: string, now: Date): VenueClock | null {
  const clock = venueWallClock(timeZone, now);
  if (!clock) return null;
  const day = WEEKDAYS.indexOf(clock.weekday as Weekday);
  return day < 0 ? null : { day, nowMin: clock.nowMin };
}

function toMinutes(hhmm: string): number | null {
  if (!LOCAL_TIME_PATTERN.test(hhmm)) return null;
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

/** `null` when the day is missing, closed, malformed, or zero-length. */
function toWindow(schedule: DaySchedule | undefined): DayWindow | null {
  if (schedule == null || schedule.closed === true) return null;
  const open = toMinutes(schedule.open);
  const close = toMinutes(schedule.close);
  if (open === null || close === null || open === close) return null;
  return { open, close, overnight: close < open, opensAt: schedule.open, closesAt: schedule.close };
}

/**
 * Derive whether a venue is trading at the instant `now`, read on the
 * venue's own clock — never the caller's.
 *
 * Windows are half-open `[open, close)`; a `close` earlier than `open`
 * spills into the next day. `null` means "render no sign": the zone is
 * not a usable IANA name.
 */
export function deriveVenueOpenState(input: DeriveVenueOpenStateInput): VenueOpenState | null {
  const {
    operatingHours,
    ianaTimezone,
    now,
    openingSoonMinutes = DEFAULT_OPENING_SOON_MINUTES,
  } = input;

  // `Intl` silently falls back to the machine zone for `undefined` — gate first.
  if (typeof ianaTimezone !== "string" || ianaTimezone.length === 0) return null;
  const clock = readVenueClock(ianaTimezone, now);
  if (clock === null) return null;

  if (!hasOperatingHours(operatingHours)) return UNSET;

  const days: readonly VenueDay[] = WEEKDAYS.map((weekday) => ({
    weekday,
    window: toWindow(operatingHours?.[weekday]),
  }));
  if (days.every(({ window }) => window === null)) return UNSET;

  const { day, nowMin } = clock;
  const today = days[day]?.window ?? null;
  if (today !== null) {
    const inDaytimeWindow = !today.overnight && today.open <= nowMin && nowMin < today.close;
    const inOvernightEvening = today.overnight && nowMin >= today.open;
    if (inDaytimeWindow || inOvernightEvening) return { state: "open", closesAt: today.closesAt };
  }

  const yesterday = days[(day + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK]?.window ?? null;
  if (yesterday !== null && yesterday.overnight && nowMin < yesterday.close) {
    return { state: "open", closesAt: yesterday.closesAt };
  }

  for (let offset = 0; offset <= DAYS_PER_WEEK; offset += 1) {
    const candidate = days[(day + offset) % DAYS_PER_WEEK];
    if (candidate === undefined || candidate.window === null) continue;
    if (offset === 0 && candidate.window.open <= nowMin) continue;
    const lead = offset * MINUTES_PER_DAY + candidate.window.open - nowMin;
    if (lead <= openingSoonMinutes) {
      return { state: "opening-soon", opensAt: candidate.window.opensAt };
    }
    return {
      state: "closed",
      opensAt: candidate.window.opensAt,
      opensOn: offset === 0 ? null : candidate.weekday,
    };
  }

  // Invariant: at least one window exists (checked above), so the loop always
  // returns within one week. This line is unreachable.
  return UNSET;
}

/**
 * The weekly state on a day the venue has closed (a holiday, "close tonight"). A day the week
 * already has no hours on keeps its state, which says when the venue opens next.
 */
function onClosedDay(weekly: VenueOpenState | null): VenueOpenState | null {
  if (weekly === null || weekly.state === "unset") return weekly;
  if (weekly.state === "closed" && weekly.opensOn !== null) return weekly;
  return { state: "closed", opensAt: null, opensOn: null };
}

/** "02:00" for minute 1560 of a service day. */
function toLocalTime(serviceMinute: number): LocalTime {
  const minute = serviceMinute % MINUTES_PER_DAY;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

interface MinuteSpan {
  readonly from: number;
  readonly to: number;
}

const overlaps = (a: MinuteSpan, b: MinuteSpan): boolean => a.from < b.to && b.from < a.to;

/** `windows` with every one of `closures` taken out. */
const without = (
  windows: readonly MinuteSpan[],
  closures: readonly MinuteSpan[]
): readonly MinuteSpan[] =>
  closures.reduce(
    (left, closure) =>
      left.flatMap(({ from, to }) =>
        [
          { from, to: Math.min(to, closure.from) },
          { from: Math.max(from, closure.to), to },
        ].filter((window) => window.from < window.to)
      ),
    windows
  );

/**
 * When the venue is open on a day: its services, less what is closed. The time between two
 * services counts as open, as in the weekly hours, unless closing a service made it.
 */
function openWindowsOf(
  services: NonNullable<AvailabilityDaySummary["services"]>,
  closures: AvailabilityDaySummary["closures"]
): readonly MinuteSpan[] {
  const running = services.map((service) => {
    const span = { from: service.opensAt, to: service.closesAt };
    const closed = closures
      .filter((c) => c.targetKind === "service" && c.venueServiceId === service.venueServiceId)
      .map((c) => ({ from: Math.max(c.from, span.from), to: Math.min(c.to, span.to) }))
      .filter((c) => c.from < c.to);
    return { closed, open: without([span], closed) };
  });
  // A service closed all day is gone from `services`; its closure still marks its hours as closed.
  const known = new Set(services.map((service) => service.venueServiceId));
  const removed = closures
    .filter((c) => c.targetKind === "service" && !known.has(c.venueServiceId ?? ""))
    .map(({ from, to }) => ({ from, to }))
    // A whole-day band has no hours: the service did not run that day, or an earlier block removed it.
    .filter(({ from, to }) => from > 0 || to < MINUTES_PER_DAY);
  const serviceClosures = [...running.flatMap(({ closed }) => closed), ...removed];
  const joined = running
    .flatMap(({ open }) => open)
    .sort((a, b) => a.from - b.from)
    .reduce<readonly MinuteSpan[]>((windows, next) => {
      const last = windows.at(-1);
      const gap = last && { from: last.to, to: next.from };
      if (!last || !gap || (gap.from < gap.to && serviceClosures.some((c) => overlaps(c, gap)))) {
        return [...windows, next];
      }
      return [...windows.slice(0, -1), { from: last.from, to: Math.max(last.to, next.to) }];
    }, []);
  return without(
    joined,
    closures.filter((c) => c.targetKind === "venue")
  );
}

/**
 * The state on the venue's service day as it really runs: special hours, an early close or a
 * closure in the middle win over the plain week (#14516). The weekly state stands until the day is known.
 */
export function openStateOnDay(input: {
  readonly weekly: VenueOpenState | null;
  readonly day: AvailabilityDaySummary | null | undefined;
  readonly now: Date;
  readonly ianaTimezone: string | null | undefined;
}): VenueOpenState | null {
  const { weekly, day, now, ianaTimezone } = input;
  if (weekly === null || !ianaTimezone || !day) return weekly;
  if (isClosedDay(day)) return onClosedDay(weekly);
  if (!day.services) return weekly;

  const minute = serviceMinuteOf(now, ianaTimezone, day.serviceDate);
  const windows = openWindowsOf(day.services, day.closures);
  const current = windows.find(({ from, to }) => from <= minute && minute < to);
  if (current) return { state: "open", closesAt: toLocalTime(current.to) };

  const next = windows.find(({ from }) => from > minute);
  if (!next) return onClosedDay(weekly);
  const opensAt = toLocalTime(next.from);
  return next.from - minute <= DEFAULT_OPENING_SOON_MINUTES
    ? { state: "opening-soon", opensAt }
    : { state: "closed", opensAt, opensOn: null };
}
