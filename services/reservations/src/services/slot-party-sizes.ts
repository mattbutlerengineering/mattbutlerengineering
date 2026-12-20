import { listSlots, type BookingSnapshot } from "@mbe/availability";
import { tableMaxCovers, type PartySizeBounds } from "@mbe/types";

/** Identifies one seating across the per-size listings: its instant and its venue service. */
export function slotKey(slot: { start: Date; venueServiceId: string }): string {
  return `${slot.start.getTime()}|${slot.venueServiceId}`;
}

/**
 * The smallest and largest party each available seating of `date` takes, so staff are not
 * offered sizes the listing itself would refuse (#11537). Each size is asked of `listSlots`,
 * the engine that lists the seatings themselves, so tables that are inactive, blocked, booked
 * or held, the party-fit rule, pacing and the venue's party limit all apply as they do there.
 * `snapshotFor` supplies the snapshot for a size (a staff-set duration is per party size).
 * A seating with no size that fits is absent from the result, and the caller attaches bounds
 * only to a seating available for the queried size. The bounds are the extremes: a size between
 * them can still be refused when table covers leave a gap (e.g. tables for 1-2 and 4-6). They
 * also differ from a staff save, which is judged as a phone booking with its real end time (see
 * `TimeSlot.partySizes`); the server stays the authority.
 */
export function partySizeBoundsBySlot(
  snapshotFor: (partySize: number) => BookingSnapshot,
  date: string,
  now: Date
): Map<string, PartySizeBounds> {
  const base = snapshotFor(1);
  const tableCeiling = Math.max(
    0,
    ...base.tables.filter((table) => table.isActive).map(tableMaxCovers),
    ...(base.combinations ?? []).filter((c) => c.isActive !== false).map((c) => c.maxSeats)
  );
  const ceiling = Math.min(tableCeiling, base.settings?.maxPartySize ?? tableCeiling);

  const bounds = new Map<string, PartySizeBounds>();
  for (let size = 1; size <= ceiling; size += 1) {
    for (const slot of listSlots(snapshotFor(size), date, size, "online", now)) {
      if (!slot.available) continue;
      const key = slotKey(slot);
      const seen = bounds.get(key);
      bounds.set(key, { min: seen?.min ?? size, max: size });
    }
  }
  return bounds;
}
