import {
  localDateTimeOf,
  projectLegacyOperatingHoursV2,
  regularScheduleOn,
} from "@mbe/availability";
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
  const day = toDbDate(today)!;
  // Any dated schedule running today; the projection tells a change from a season.
  const changed = await prisma.dateException.findFirst({
    where: {
      venueId: venue.id,
      kind: "use_schedule",
      OR: [{ endsOn: null }, { endsOn: { gte: day } }],
      deletedAt: null,
      startsOn: { lte: day },
    },
    select: { id: true },
  });
  if (!changed) return venue.operatingHours;
  // Closures do not change a regular week, so they are left out.
  const stored = await readStoredConfigV2(prisma, venue.id);
  const config = { ...stored.config, availabilityBlocks: [] };
  const regular = regularScheduleOn(config, today);
  if (!regular || regular.isDefault) return venue.operatingHours;
  return projectLegacyOperatingHoursV2(config, today);
}
