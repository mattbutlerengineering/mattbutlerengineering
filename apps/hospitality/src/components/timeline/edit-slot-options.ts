import { tableMaxCovers } from "@mbe/types";
import type { DateAvailability, PartySizeBounds, TimeSlot } from "@mbe/types";
import { wallTimeInputValue } from "../../utils/venue-wall-time.js";

/**
 * Narrowing for the edit drawer from the availability engine's slots for the reservation's date
 * and party size. The server stays the authority on save; these only stop the form offering
 * what it would refuse. The reservation's current values are always kept selectable, since the
 * engine may no longer offer its time.
 */

/**
 * Venue-local `HH:mm` of every available slot plus the reservation's own start (`currentIso`,
 * null once the date has moved off the reservation's own),
 * in service-day order (sorted by instant, so a past-midnight slot comes last); null with no slots.
 */
export function startTimeOptions(
  slots: readonly TimeSlot[],
  timeZone: string | undefined,
  currentIso: string | null
): string[] | null {
  const offered = slots.filter((slot) => slot.available).map((slot) => slot.time);
  if (offered.length === 0) return null;
  const byValue = new Map<string, number>();
  for (const iso of [...offered, ...(currentIso ? [currentIso] : [])]) {
    const value = wallTimeInputValue(iso, timeZone);
    if (!byValue.has(value)) byValue.set(value, Date.parse(iso));
  }
  return [...byValue.entries()].sort((a, b) => a[1] - b[1]).map(([value]) => value);
}

/**
 * Ids of the tables free at `start`, plus `keepTableId` (the reservation's own table while its
 * start is unchanged, or when the engine cannot list it for this party); null when `start` is not a listed slot.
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

/**
 * The dates the engine accepts (open, with a seating still offered inside the booking window)
 * plus the reservation's own date and any `keep` dates (the one now selected), which stay
 * selectable; in calendar order.
 */
export function dateOptions(
  dates: readonly DateAvailability[],
  currentDate: string,
  ...keep: string[]
): string[] {
  const open = dates.filter((day) => day.hasAvailability && !day.closure).map((day) => day.date);
  return [...new Set([...open, currentDate, ...keep])].sort();
}

/**
 * The party-size bounds the engine put on the available slot at `start`; null when the slot is
 * not listed, is unavailable, or carries none (an older server).
 */
export function slotPartySizes(
  slots: readonly TimeSlot[],
  timeZone: string | undefined,
  start: string
): PartySizeBounds | null {
  const slot = slots.find(
    (candidate) => candidate.available && wallTimeInputValue(candidate.time, timeZone) === start
  );
  return slot?.partySizes ?? null;
}

/** Why a party size is outside what the chosen time or table takes. */
export type PartySizeFlag =
  | { kind: "slot"; min: number; max: number }
  | { kind: "table"; name: string; min: number; max: number };

interface PartySizeFlagInput {
  size: number | null;
  bounds: PartySizeBounds | null;
  table: { name: string; minCovers: number; capacity: number; maxCovers: number | null } | null;
  /** The reservation's own size on its own slot / table: never flagged there. */
  own: { slot: boolean; table: boolean };
}

/**
 * Where `size` falls outside the chosen slot's bounds or the chosen table's covers. A warning,
 * not a block: the form keeps the size and the server decides on save. The slot's bounds are
 * its extremes, so a size inside them can still be refused when table covers leave a gap.
 */
export function partySizeFlags({ size, bounds, table, own }: PartySizeFlagInput): PartySizeFlag[] {
  if (size === null) return [];
  const flags: PartySizeFlag[] = [];
  if (bounds && !own.slot && (size < bounds.min || size > bounds.max)) {
    flags.push({ kind: "slot", min: bounds.min, max: bounds.max });
  }
  if (table && !own.table) {
    const max = tableMaxCovers(table);
    if (size < table.minCovers || size > max) {
      flags.push({ kind: "table", name: table.name, min: table.minCovers, max });
    }
  }
  return flags;
}
