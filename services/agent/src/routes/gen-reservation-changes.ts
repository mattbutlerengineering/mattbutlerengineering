import { serviceDayInstant } from "@mbe/availability";
import type { ServiceDayOf } from "../lib/tonight.js";
import { localTimeIn, todayIn } from "./gen-tool-support.js";

export interface ModifyUpdates {
  readonly date?: string | undefined;
  readonly startTime?: string | undefined;
  readonly endTime?: string | undefined;
  readonly partySize?: number | undefined;
  readonly tableId?: string | undefined;
  readonly notes?: string | undefined;
}

/** Venue-local date and clocks to ISO start and end; undefined when unreadable. */
export type WindowOf = (
  date: string,
  startTime: string,
  endTime: string,
  timeZone: string | undefined
) => { start: string; end: string } | undefined;

const MINUTES_PER_DAY = 24 * 60;
/** A named end more than this after the start means an end clock before the start rolled to the next day. */
const MAX_SAME_DAY_STAY_MS = 12 * 60 * 60 * 1000;
const END_BEFORE_START =
  "The end time must be after the start time, so nothing was changed. Name an end time later than the start, or leave the end off to keep the booking's length.";

/** The service day travels with a date move, so the service judges the new time on the new day. */
function dateField(
  updates: ModifyUpdates,
  moved: boolean,
  bookedDay: string | undefined,
  newDay: string | undefined
): { date?: string } {
  if (newDay !== undefined && bookedDay !== undefined) {
    return newDay === bookedDay ? {} : { date: newDay };
  }
  return moved && updates.date !== undefined ? { date: updates.date } : {};
}

/** Whether `updates` could move the booking in time, so its service day matters. */
export const movesTime = (updates: ModifyUpdates): boolean =>
  updates.date !== undefined || updates.startTime !== undefined;

/**
 * The date a change asks for. The booking's own service day sent back is not a move: read as a
 * calendar date, it would put a booking after midnight on the night before (#14595).
 */
export const askedDate = (
  date: string | undefined,
  serviceDate: string | undefined
): string | undefined => (date === serviceDate ? undefined : date);

/**
 * The calendar date of `clock` on the booking's own night: "push it to 00:30" on a Friday booking
 * is Saturday's date, and "back to 21:00" from there is Friday's (#14595).
 */
export function sameNightDate(
  startTime: string,
  clock: string | undefined,
  timeZone: string | undefined,
  serviceDayOf: ServiceDayOf
): string | undefined {
  const start = new Date(startTime);
  if (Number.isNaN(start.getTime())) return undefined;
  const current = todayIn(timeZone, start);
  const night = serviceDayOf(startTime);
  const parts = /^(\d{1,2}):(\d{2})$/.exec(clock ?? "");
  if (night === undefined || !parts) return current;
  const minute = Number(parts[1]) * 60 + Number(parts[2]);
  for (const at of [minute, minute + MINUTES_PER_DAY]) {
    const instant = serviceDayInstant(night, at, timeZone ?? "UTC");
    if (instant && serviceDayOf(instant.toISOString()) === night) return todayIn(timeZone, instant);
  }
  return current;
}

/**
 * What a modify must send: only the fields that differ from the booking, with the times as
 * instants. A time the user left alone keeps the booking's own venue-local date and clock, so a
 * booking near midnight stays on the venue's date. An error when a time can't be read or nothing
 * differs.
 */
export function reservationChanges(
  booking: {
    readonly date?: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly partySize: number;
    readonly tableId: string;
    readonly notes: string | null;
  },
  asked: ModifyUpdates,
  timeZone: string | undefined,
  windowOf: WindowOf,
  unreadable: string,
  serviceDayOf: ServiceDayOf = () => undefined
): { update: Record<string, unknown> } | { error: string } {
  const updates = { ...asked, date: askedDate(asked.date, booking.date) };
  const startDate = new Date(booking.startTime);
  const current = {
    date: Number.isNaN(startDate.getTime()) ? undefined : todayIn(timeZone, startDate),
    startTime: localTimeIn(booking.startTime, timeZone),
    endTime: localTimeIn(booking.endTime, timeZone),
  };
  const differs = (key: "date" | "startTime" | "endTime") =>
    updates[key] !== undefined && updates[key] !== current[key];
  const update: Record<string, unknown> = {
    ...(updates.partySize !== undefined && updates.partySize !== booking.partySize
      ? { partySize: updates.partySize }
      : {}),
    ...(updates.tableId !== undefined && updates.tableId !== booking.tableId
      ? { tableId: updates.tableId }
      : {}),
    ...(updates.notes !== undefined && updates.notes !== (booking.notes ?? "")
      ? { notes: updates.notes }
      : {}),
  };
  if (differs("date") || differs("startTime") || differs("endTime")) {
    const date =
      updates.date ??
      sameNightDate(booking.startTime, updates.startTime, timeZone, serviceDayOf) ??
      current.date;
    const start = updates.startTime ?? current.startTime;
    // An end the user left alone, or sent back as the booking's old end, keeps the booking's length.
    const endNamed = differs("endTime");
    const end = endNamed ? updates.endTime : current.endTime;
    const window = date && start && end ? windowOf(date, start, end, timeZone) : undefined;
    if (!window) return { error: unreadable };
    const begins = Date.parse(window.start);
    const dated = dateField(
      updates,
      differs("date"),
      booking.date ?? serviceDayOf(booking.startTime),
      serviceDayOf(window.start)
    );
    const length = Date.parse(booking.endTime) - Date.parse(booking.startTime);
    if (endNamed) {
      if (Date.parse(window.end) - begins > MAX_SAME_DAY_STAY_MS)
        return { error: END_BEFORE_START };
      return {
        update: {
          ...update,
          ...dated,
          startTime: window.start,
          endTime: window.end,
        },
      };
    }
    const keptEnd = Number.isFinite(length) && length > 0 ? new Date(begins + length) : undefined;
    if (!keptEnd) return { error: unreadable };
    return {
      update: {
        ...update,
        ...dated,
        startTime: window.start,
        endTime: keptEnd.toISOString(),
      },
    };
  }
  return Object.keys(update).length > 0
    ? { update }
    : { error: "Nothing differs from the booking, so nothing was changed." };
}
