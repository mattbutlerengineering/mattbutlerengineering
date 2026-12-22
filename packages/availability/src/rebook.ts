import { addDays } from "./civil-date.js";
import { listSlotsV2 } from "./engine-v2.js";
import { localDateTimeOf } from "./instant.js";
import type { TraceWindow } from "./pipeline/run-pipeline.js";
import type { BookingSnapshotV2 } from "./resolve-day-v2.js";
import type { Slot } from "./slots.js";
import { MINUTES_PER_DAY } from "./types.js";

export const MAX_REBOOK_OFFERS = 3;
export const REBOOK_WINDOW_DAYS = 14;

/** The id of a rebooking offer: the slot's start instant. */
export function rebookOfferId(start: Date): string {
  return start.toISOString();
}

export interface RebookReservation {
  startTime: Date;
  partySize: number;
}

/** `picker`: nothing qualifies, so the message links to the full picker instead. */
export type RebookResult = { kind: "offers"; slots: Slot[] } | { kind: "picker" };

function timeOfDayDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % MINUTES_PER_DAY;
  return Math.min(diff, MINUTES_PER_DAY - diff);
}

interface Ranked {
  slot: Slot;
  distance: number;
  dayRank: number;
}

function compareRanked(a: Ranked, b: Ranked): number {
  return (
    a.dayRank - b.dayRank ||
    a.distance - b.distance ||
    a.slot.start.getTime() - b.slot.start.getTime()
  );
}

function rankDay(slots: Slot[], originalMinute: number, timezone: string): Ranked[] {
  return slots
    .map((slot) => ({
      slot,
      distance: timeOfDayDistance(localDateTimeOf(slot.start, timezone).minute, originalMinute),
      dayRank: 0,
    }))
    .sort(compareRanked)
    .map((ranked, dayRank) => ({ ...ranked, dayRank }));
}

export function rebookOffers(
  snapshot: BookingSnapshotV2,
  reservation: RebookReservation,
  now: Date,
  window?: TraceWindow
): RebookResult {
  const { timezone } = snapshot;
  const originalMinute = localDateTimeOf(reservation.startTime, timezone).minute;
  const today = localDateTimeOf(now, timezone).date;
  const facts = window ? { window } : undefined;
  const isOffer = (s: Slot) =>
    s.available &&
    s.start.getTime() > now.getTime() &&
    s.start.getTime() !== reservation.startTime.getTime();

  const chosen = Array.from({ length: REBOOK_WINDOW_DAYS + 1 }, (_, i) => addDays(today, i - 1))
    .flatMap((date) => {
      const open = listSlotsV2(
        snapshot,
        date,
        reservation.partySize,
        "online",
        now,
        undefined,
        facts
      ).filter(isOffer);
      return rankDay(open, originalMinute, timezone);
    })
    .sort(compareRanked)
    .slice(0, MAX_REBOOK_OFFERS)
    .map((r) => r.slot)
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  return chosen.length === 0 ? { kind: "picker" } : { kind: "offers", slots: chosen };
}
