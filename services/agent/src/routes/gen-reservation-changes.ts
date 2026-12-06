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

/**
 * What a modify must send: only the fields that differ from the booking, with the times as
 * instants. A time the user left alone keeps the booking's own venue-local date and clock, so a
 * booking near midnight stays on the venue's date. An error when a time can't be read or nothing
 * differs.
 */
export function reservationChanges(
  booking: {
    readonly startTime: string;
    readonly endTime: string;
    readonly partySize: number;
    readonly tableId: string;
    readonly notes: string | null;
  },
  updates: ModifyUpdates,
  timeZone: string | undefined,
  windowOf: WindowOf,
  unreadable: string
): { update: Record<string, unknown> } | { error: string } {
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
    const date = updates.date ?? current.date;
    const start = updates.startTime ?? current.startTime;
    const end = updates.endTime ?? current.endTime;
    const window = date && start && end ? windowOf(date, start, end, timeZone) : undefined;
    if (!window) return { error: unreadable };
    return { update: { ...update, startTime: window.start, endTime: window.end } };
  }
  return Object.keys(update).length > 0
    ? { update }
    : { error: "Nothing differs from the booking, so nothing was changed." };
}
