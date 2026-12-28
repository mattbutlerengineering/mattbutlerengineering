import type { AvailabilityConfigV2, WeeklySchedule } from "@mbe/types";
import type { ServiceDate } from "./types.js";

/**
 * The venue's regular week on `date`: the schedule an open-ended `use_schedule` switched to once
 * it has started ("Apply starting on a date"), otherwise the default schedule. A season, which has
 * an end, never counts as the regular week.
 */
export function regularScheduleOn(
  config: AvailabilityConfigV2,
  date: ServiceDate
): WeeklySchedule | null {
  const live = config.weeklySchedules.filter((s) => !s.archivedAt);
  // At most one is live and open-ended (Invariant E2).
  const switched = config.dateExceptions.flatMap((ex) =>
    ex.kind === "use_schedule" && !ex.deletedAt && ex.endsOn == null && ex.startsOn <= date
      ? live.filter((s) => s.id === ex.scheduleId)
      : []
  )[0];
  return switched ?? live.find((s) => s.isDefault) ?? null;
}
