import { localDateTimeOf, projectLegacyOperatingHoursV2 } from "@mbe/availability";
import { toDbDate } from "./availability-config-shared.js";
import { readStoredConfigV2 } from "./availability-snapshot-v2.js";
import { prisma } from "./database.js";

/**
 * The opening hours to show guests today. The stored `Venue.operatingHours` is projected from the
 * default schedule when the configuration is saved, so it misses a dated change to the regular
 * week that has started since ("Apply starting on a date"); those hours are read live.
 *
 * Runs in the caller's venue context: the lookup finds nothing outside it (RLS).
 */
export async function publicOperatingHours(
  venue: { id: string; ianaTimezone: string; operatingHours: unknown },
  now: Date = new Date()
): Promise<unknown> {
  const today = localDateTimeOf(now, venue.ianaTimezone).date;
  const changed = await prisma.dateException.findFirst({
    where: {
      venueId: venue.id,
      kind: "use_schedule",
      endsOn: null,
      deletedAt: null,
      startsOn: { lte: toDbDate(today)! },
    },
    select: { id: true },
  });
  if (!changed) return venue.operatingHours;
  // Closures do not change a regular week, so they are left out.
  const { config } = await readStoredConfigV2(prisma, venue.id);
  return projectLegacyOperatingHoursV2({ ...config, availabilityBlocks: [] }, today);
}
