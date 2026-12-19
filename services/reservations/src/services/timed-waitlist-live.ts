import {
  addDays,
  localDateTimeOf,
  resolveDay,
  runPipeline,
  serviceDayInstant,
} from "@mbe/availability";
import { prisma } from "./database.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { bookingWindow } from "./slot-rules.js";
import type { SlotVerdict, TimedSlot } from "./timed-waitlist.js";

const MINUTES_PER_HOUR = 60;

function minuteOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * MINUTES_PER_HOUR + minutes;
}

/**
 * The server's own guest-channel pipeline run for one slot, plus the day's waitlist switch.
 * Read-only. A venue that is gone, or a clock time the venue skips, is `unavailable` with no
 * code, so it is never waitlistable. Callers must be inside the venue's context.
 */
export async function liveWalk(
  venueId: string,
  query: TimedSlot & { partySize: number },
  now: Date
): Promise<SlotVerdict> {
  const { serviceDate, time, partySize } = query;
  const { snapshot, venueSettings } = await loadAvailabilitySnapshot(
    venueId,
    addDays(serviceDate, -1),
    serviceDate,
    now
  );
  const start = serviceDayInstant(serviceDate, minuteOf(time), snapshot.timezone);
  if (!start) return { outcome: "unavailable", waitlistOpen: false };

  const isPast = serviceDate < localDateTimeOf(now, snapshot.timezone).date;
  const window = isPast
    ? undefined
    : (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
        bookingWindow(venueSettings, now, snapshot.timezone)
      );
  const result = runPipeline(snapshot, { start, partySize, channel: "online" }, now, { window });
  return {
    outcome: result.outcome,
    ...(result.code ? { code: result.code } : {}),
    waitlistOpen: resolveDay(snapshot, serviceDate).bookingOpen.waitlist,
  };
}

/** False when no bookable table could ever seat the party (issue assumption: do not waitlist it). */
export async function liveCanEverSeat(venueId: string, partySize: number): Promise<boolean> {
  const tables = await prisma.table.findMany({
    where: bookableTableWhere(venueId),
    select: { capacity: true, maxCovers: true },
  });
  return tables.some((table) => Math.max(table.capacity, table.maxCovers ?? 0) >= partySize);
}
