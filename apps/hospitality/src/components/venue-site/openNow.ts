import { MINUTES_PER_DAY, type OpenWindow } from "@mbe/availability";
import type { OperatingHours } from "@mbe/types";

export type DayName =
  "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";

/** `Date#getDay()` order: index 0 is Sunday. */
const DAYS: readonly DayName[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/** The hours a date really has, which win over the weekly ones; an empty list is a closed date. */
export type DateOverrides = Readonly<Record<string, readonly OpenWindow[] | undefined>>;

export type OpenStatus =
  | { state: "open"; closesAt: string }
  | {
      state: "closed";
      /** Next opening in venue-local time; `daysAhead` 0 means later today. */
      nextOpen?: { day: DayName; time: string; daysAhead: number };
    };

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutes(time: string): number | null {
  const m = HH_MM.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "01:00" for minute 1500 of a service day. */
export function wallTime(minute: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;
}

/** A shift whose close is not after its open runs past midnight. */
function weeklyWindows(hours: OperatingHours, day: DayName): readonly OpenWindow[] {
  const d = hours[day];
  if (!d || d.closed === true) return [];
  const from = minutes(d.open);
  const to = minutes(d.close);
  if (from === null || to === null) return [];
  return [{ from, to: to <= from ? to + MINUTES_PER_DAY : to }];
}

/** Venue-local weekday index and minute of day for `now`, or null for an unknown zone. */
function localClock(
  now: Date,
  timeZone: string
): { dayIndex: number; minute: number; date: string } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const dayIndex = DAYS.indexOf(get("weekday").toLowerCase() as DayName);
    if (dayIndex < 0) return null;
    return {
      dayIndex,
      minute: Number(get("hour")) * 60 + Number(get("minute")),
      date: `${get("year")}-${get("month")}-${get("day")}`,
    };
  } catch {
    return null;
  }
}

/** Venue-local weekday name for `now`, or null if `timeZone` is unreadable. */
export function getLocalWeekday(now: Date, timeZone: string): DayName | null {
  const clock = localClock(now, timeZone);
  return clock ? (DAYS[clock.dayIndex] ?? null) : null;
}

/** Venue-local YYYY-MM-DD for `now`, or null if `timeZone` is unreadable. */
export function getLocalDate(now: Date, timeZone: string): string | null {
  return localClock(now, timeZone)?.date ?? null;
}

/** `date` (YYYY-MM-DD) moved by `days`; calendar arithmetic only, so no zone is involved. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Whether a venue is open at `now`, read in the venue's own timezone (never
 * the viewer's). Yesterday's hours can still be running past midnight.
 * Anything unreadable is "closed".
 *
 * `dateOverrides` carries the hours the venue really keeps on a date (venue-local
 * YYYY-MM-DD), after special hours and closures. Hours belong to the service date
 * they open on, so an override also governs its overnight tail.
 */
export function getOpenStatus(
  operatingHours: OperatingHours | null | undefined,
  ianaTimezone: string,
  now: Date,
  dateOverrides: DateOverrides = {}
): OpenStatus {
  if (!operatingHours) return { state: "closed" };
  const clock = localClock(now, ianaTimezone);
  if (!clock) return { state: "closed" };

  const dayOf = (ahead: number): DayName => DAYS[(clock.dayIndex + ahead + 7) % 7]!;
  /** A date's windows, in minutes from today's midnight. */
  const windowsOn = (ahead: number): readonly OpenWindow[] =>
    (dateOverrides[addDays(clock.date, ahead)] ?? weeklyWindows(operatingHours, dayOf(ahead))).map(
      ({ from, to }) => ({
        from: from + ahead * MINUTES_PER_DAY,
        to: to + ahead * MINUTES_PER_DAY,
      })
    );

  const coming = Array.from({ length: 9 }, (_, i) => windowsOn(i - 1)).flat();
  const current = coming.find(({ from, to }) => from <= clock.minute && clock.minute < to);
  if (current) return { state: "open", closesAt: wallTime(current.to) };

  const next = coming.find(({ from }) => from > clock.minute);
  if (!next) return { state: "closed" };
  const daysAhead = Math.floor(next.from / MINUTES_PER_DAY);
  return {
    state: "closed",
    nextOpen: { day: dayOf(daysAhead), time: wallTime(next.from), daysAhead },
  };
}
