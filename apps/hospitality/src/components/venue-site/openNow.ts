import type { OperatingHours } from "@mbe/types";

type DayName = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";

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

interface Shift {
  open: number;
  close: number;
  openTime: string;
  closeTime: string;
}

function shiftFor(hours: OperatingHours, day: DayName): Shift | null {
  const d = hours[day];
  if (!d || d.closed === true) return null;
  const open = minutes(d.open);
  const close = minutes(d.close);
  if (open === null || close === null) return null;
  return { open, close, openTime: d.open, closeTime: d.close };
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

/** `date` (YYYY-MM-DD) moved by `days`; calendar arithmetic only, so no zone is involved. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Whether a venue is open at `now`, read in the venue's own timezone (never
 * the viewer's). A shift whose close is not after its open runs past midnight,
 * so yesterday's shift can still be running. Anything unreadable is "closed".
 *
 * `closedDates` is the booking widget's own closed-dates feed (venue-local
 * YYYY-MM-DD, the public availability `dates` route), so a date exception or
 * closure that stops the widget offering slots also stops this saying "open".
 * A shift belongs to the service date it opens on; a closed date drops its shift.
 */
export function getOpenStatus(
  operatingHours: OperatingHours | null | undefined,
  ianaTimezone: string,
  now: Date,
  closedDates: readonly string[] = []
): OpenStatus {
  if (!operatingHours) return { state: "closed" };
  const clock = localClock(now, ianaTimezone);
  if (!clock) return { state: "closed" };

  const closed = new Set(closedDates);
  const shiftOn = (ahead: number): Shift | null =>
    closed.has(addDays(clock.date, ahead))
      ? null
      : shiftFor(operatingHours, DAYS[(clock.dayIndex + ahead + 7) % 7]!);

  const yesterday = shiftOn(-1);
  if (yesterday && yesterday.close <= yesterday.open && clock.minute < yesterday.close) {
    return { state: "open", closesAt: yesterday.closeTime };
  }

  const today = shiftOn(0);
  if (today && clock.minute >= today.open) {
    if (today.close <= today.open || clock.minute < today.close) {
      return { state: "open", closesAt: today.closeTime };
    }
  }

  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = DAYS[(clock.dayIndex + ahead) % 7]!;
    const shift = shiftOn(ahead);
    if (!shift) continue;
    if (ahead === 0 && shift.open <= clock.minute) continue;
    return { state: "closed", nextOpen: { day, time: shift.openTime, daysAhead: ahead } };
  }
  return { state: "closed" };
}
