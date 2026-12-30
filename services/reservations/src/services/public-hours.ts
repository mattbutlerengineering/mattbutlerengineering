import {
  localDateTimeOf,
  regularScheduleOn,
  weeklyHoursOf,
  withOpeningPeriods,
  type LegacyOperatingHours,
} from "@mbe/availability";
import { toDbDate } from "./availability-config-shared.js";
import { prisma } from "./database.js";

/**
 * The opening hours to show guests today. The stored `Venue.operatingHours` is projected from the
 * default schedule when the configuration is saved, so it misses a dated change to the regular
 * week that has started since ("Apply starting on a date"); those hours are read live.
 *
 * Public reads call this, so it takes two small queries, one after the other: the full
 * configuration read fans out wider than the connection pool. Runs in the caller's venue
 * context; the lookups find nothing outside it (RLS).
 */
export async function publicOperatingHours(
  venue: { id: string; ianaTimezone: string; operatingHours: unknown },
  now: Date = new Date()
): Promise<unknown> {
  const today = localDateTimeOf(now, venue.ianaTimezone).date;
  const switches = await prisma.dateException.findMany({
    where: {
      venueId: venue.id,
      kind: "use_schedule",
      deletedAt: null,
      OR: [{ endsOn: null }, { endsOn: { gte: toDbDate(today)! } }],
    },
    select: {
      id: true,
      startsOn: true,
      endsOn: true,
      schedule: { select: { id: true, name: true, isDefault: true, archivedAt: true } },
    },
  });
  const dated = switches.flatMap(({ schedule, ...ex }) =>
    schedule && !schedule.archivedAt ? [{ ...ex, schedule }] : []
  );
  const regular = regularScheduleOn(
    {
      weeklySchedules: dated.map(({ schedule: { id, name, isDefault } }) => ({
        id,
        name,
        isDefault,
      })),
      dateExceptions: dated.map((ex) => ({
        id: ex.id,
        kind: "use_schedule",
        startsOn: ex.startsOn.toISOString().slice(0, 10),
        endsOn: ex.endsOn?.toISOString().slice(0, 10) ?? null,
        scheduleId: ex.schedule.id,
        source: "manual",
      })),
    },
    today
  );
  const changed = regular && !regular.isDefault ? regular : null;
  const rows = await prisma.weeklyScheduleService.findMany({
    where: {
      ...(changed
        ? { weeklyScheduleId: changed.id }
        : { venueId: venue.id, weeklySchedule: { isDefault: true, archivedAt: null } }),
      venueService: { archivedAt: null },
    },
    select: { weekday: true, opensAt: true, closesAt: true },
  });
  const hours = changed
    ? weeklyHoursOf(rows)
    : (venue.operatingHours as LegacyOperatingHours | null);
  return hours && withOpeningPeriods(hours, rows);
}
