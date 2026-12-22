import { listSlotsV2 } from "./engine-v2.js";
import type { BookingSnapshotV2 } from "./resolve-day-v2.js";
import type { BookingChannel } from "./slots.js";
import type { ServiceDate } from "./types.js";

export interface DayDiff {
  serviceDate: ServiceDate;
  /** Seating minutes (past the service day's midnight) guests gain, ascending. */
  added: number[];
  /** Seating minutes guests lose, ascending. */
  removed: number[];
}

export interface DiffDaysOptions {
  partySize: number;
  channel: BookingChannel;
  now: Date;
  /** Count only seatings with a table that fits the party, not every listed time. */
  bookableOnly?: boolean;
}

const minutesOn = (snapshot: BookingSnapshotV2, date: ServiceDate, o: DiffDaysOptions) =>
  new Set(
    listSlotsV2(snapshot, date, o.partySize, o.channel, o.now)
      .filter((s) => !o.bookableOnly || s.available)
      .map((s) => s.minute)
  );

const onlyIn = (a: Set<number>, b: Set<number>): number[] =>
  [...a].filter((m) => !b.has(m)).sort((x, y) => x - y);

/**
 * Which listed seating times change per date between two V2 snapshots.
 */
export function diffDays(
  before: BookingSnapshotV2,
  after: BookingSnapshotV2,
  dates: readonly ServiceDate[],
  options: DiffDaysOptions
): DayDiff[] {
  return dates.map((serviceDate) => {
    const was = minutesOn(before, serviceDate, options);
    const now = minutesOn(after, serviceDate, options);
    return { serviceDate, added: onlyIn(now, was), removed: onlyIn(was, now) };
  });
}
