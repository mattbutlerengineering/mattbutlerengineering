import type { AvailabilityConfigV2, DateException, WeeklySchedule } from "@mbe/types";
import { addDays } from "./civil-date.js";
import type { ServiceDate } from "./types.js";

type UseSchedule = Extract<DateException, { kind: "use_schedule" }>;

/**
 * The switch before `next`: scheduling a change ends the one before it on its eve. A season can end
 * that day too, but it sits inside the switch it interrupts, so the earliest to start is the switch.
 */
function switchBefore(next: UseSchedule, all: readonly UseSchedule[]): UseSchedule | undefined {
  const eve = addDays(next.startsOn, -1);
  return all
    .filter((ex) => ex.endsOn === eve && ex.startsOn <= eve)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
}

/**
 * The venue's regular week on `date`: the schedule its latest started switch turned to ("Apply
 * starting on a date"), otherwise the default schedule. The latest switch is open-ended; earlier
 * ones hand over to it day by day. A season does not count as the regular week, except one that
 * runs right up to the first switch: it is stored like an earlier switch, and the default schedule
 * it covers never runs again.
 */
export function regularScheduleOn(
  config: Pick<AvailabilityConfigV2, "weeklySchedules" | "dateExceptions">,
  date: ServiceDate
): WeeklySchedule | null {
  const live = config.weeklySchedules.filter((s) => !s.archivedAt);
  const switches = config.dateExceptions.filter(
    (ex): ex is UseSchedule => ex.kind === "use_schedule" && !ex.deletedAt
  );
  // At most one is live and open-ended (Invariant E2).
  let current = switches.find((ex) => ex.endsOn == null);
  while (current && current.startsOn > date) current = switchBefore(current, switches);
  return live.find((s) => s.id === current?.scheduleId) ?? live.find((s) => s.isDefault) ?? null;
}
