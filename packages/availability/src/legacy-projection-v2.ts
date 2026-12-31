import type { AvailabilityConfigV2, WeeklyScheduleService } from "@mbe/types";
import { regularScheduleOn } from "./regular-schedule.js";
import { MINUTES_PER_DAY, WEEKDAYS, type ServiceDate, type Weekday } from "./types.js";

export interface LegacyDayHours {
  open: string;
  close: string;
  closed?: boolean;
  periods?: { open: string; close: string }[];
}

export type LegacyOperatingHours = Record<Weekday, LegacyDayHours>;

/**
 * Projects the legacy `Venue.operatingHours` JSON column from a V2 availability
 * configuration (ADR-041).
 *
 * Uses the live default `WeeklySchedule`, or with `asOf` the regular week in force
 * that day (`regularScheduleOn`). When that schedule has no live
 * `WeeklyScheduleService` rows, uses the live open-ended `use_schedule`
 * `DateException` (`endsOn == null`) instead
 *     (e.g. a venue migrated from a dated regular-week handover where the old
 *     regular schedule ended and the new regular schedule starts in the future).
 *
 * Per weekday, returns the earliest opening and latest closing across live
 * `VenueService` rows running on that weekday, wrapping closes past midnight
 * modulo 1440 to match the legacy column format.
 */

const CLOSED_DAY: LegacyDayHours = { open: "00:00", close: "00:00", closed: true };

function clock(minute: number): string {
  const m = minute % MINUTES_PER_DAY;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function projectLegacyOperatingHoursV2(
  config: AvailabilityConfigV2,
  asOf?: ServiceDate
): LegacyOperatingHours {
  const liveSchedules = new Map(
    config.weeklySchedules.filter((s) => !s.archivedAt).map((s) => [s.id, s])
  );
  const liveVenueServices = new Set(
    config.venueServices.filter((v) => !v.archivedAt).map((v) => v.id)
  );

  const defaultSchedule = [...liveSchedules.values()].find((s) => s.isDefault) ?? null;
  const openEndedException =
    config.dateExceptions.find(
      (e): e is Extract<AvailabilityConfigV2["dateExceptions"][number], { kind: "use_schedule" }> =>
        !e.deletedAt &&
        e.kind === "use_schedule" &&
        e.endsOn == null &&
        liveSchedules.has(e.scheduleId)
    ) ?? null;

  const liveRowsFor = (scheduleId: string | null) =>
    scheduleId == null
      ? []
      : config.weeklyScheduleServices.filter(
          (r) => r.weeklyScheduleId === scheduleId && liveVenueServices.has(r.venueServiceId)
        );

  const regular = asOf === undefined ? defaultSchedule : regularScheduleOn(config, asOf);
  const regularRows = liveRowsFor(regular?.id ?? null);
  const activeRows =
    openEndedException !== null && regularRows.length === 0
      ? liveRowsFor(openEndedException.scheduleId)
      : regularRows;

  return weeklyHoursOf(activeRows);
}

/** Each weekday's first opening and last closing across `rows`, in the legacy column format. */
export function weeklyHoursOf(
  rows: readonly Pick<WeeklyScheduleService, "weekday" | "opensAt" | "closesAt">[]
): LegacyOperatingHours {
  const dayHours = (day: Weekday): LegacyDayHours => {
    // WEEKDAYS is Monday-first; stored weekday is 0 = Sunday .. 6 = Saturday.
    const storedWeekday = (WEEKDAYS.indexOf(day) + 1) % 7;
    const services = rows.filter((r) => r.weekday === storedWeekday);
    if (services.length === 0) return CLOSED_DAY;
    const open = Math.min(...services.map((s) => s.opensAt));
    const close = Math.max(...services.map((s) => s.closesAt));
    return { open: clock(open), close: clock(close) };
  };

  return Object.fromEntries(WEEKDAYS.map((day) => [day, dayHours(day)])) as LegacyOperatingHours;
}

/**
 * Adds `periods` to each day of `hours` whose services leave a gap, so lunch and dinner do not
 * read as open straight through. A day whose range does not match `rows` is left as it is.
 */
export function withOpeningPeriods(
  hours: LegacyOperatingHours,
  rows: readonly Pick<WeeklyScheduleService, "weekday" | "opensAt" | "closesAt">[]
): LegacyOperatingHours {
  const result = { ...hours };
  for (const day of WEEKDAYS) {
    const stored = hours[day];
    // WEEKDAYS is Monday-first; stored weekday is 0 = Sunday .. 6 = Saturday.
    const storedWeekday = (WEEKDAYS.indexOf(day) + 1) % 7;
    const merged: { from: number; to: number }[] = [];
    const services = rows
      .filter((r) => r.weekday === storedWeekday)
      .sort((a, b) => a.opensAt - b.opensAt);
    for (const { opensAt, closesAt } of services) {
      const last = merged[merged.length - 1];
      if (last && opensAt <= last.to) last.to = Math.max(last.to, closesAt);
      else merged.push({ from: opensAt, to: closesAt });
    }
    if (!stored || stored.closed || merged.length < 2) continue;
    const matches =
      clock(merged[0]!.from) === stored.open &&
      clock(merged[merged.length - 1]!.to) === stored.close;
    if (!matches) continue;
    result[day] = {
      ...stored,
      periods: merged.map(({ from, to }) => ({ open: clock(from), close: clock(to) })),
    };
  }
  return result;
}
