import type { TimeSlot } from "@mbe/types";
import { wallTimeInputValue } from "../../utils/venue-wall-time.js";

/**
 * Narrowing for the edit drawer from the availability engine's slots for the reservation's date
 * and party size. The server stays the authority on save; these only stop the form offering
 * what it would refuse. The reservation's own booking can occupy its slot or table in the
 * engine's view, so its current values are always kept selectable.
 */

/** Venue-local `HH:mm` of every available slot plus `current`, in clock order; null with no slots. */
export function startTimeOptions(
  slots: readonly TimeSlot[],
  timeZone: string | undefined,
  current: string
): string[] | null {
  const offered = slots
    .filter((slot) => slot.available)
    .map((slot) => wallTimeInputValue(slot.time, timeZone));
  if (offered.length === 0) return null;
  return [...new Set([...offered, current])].sort();
}

/**
 * Ids of the tables free at `start`, plus `keepTableId` (the reservation's own table while its
 * start is unchanged); null when `start` is not a listed slot.
 */
export function offeredTableIds(
  slots: readonly TimeSlot[],
  timeZone: string | undefined,
  start: string,
  keepTableId: string | null
): Set<string> | null {
  const slot = slots.find(
    (candidate) => candidate.available && wallTimeInputValue(candidate.time, timeZone) === start
  );
  if (!slot?.tables) return null;
  return new Set([...slot.tables.map((table) => table.id), ...(keepTableId ? [keepTableId] : [])]);
}
