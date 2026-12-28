import type { AvailabilityConfigV2, WeeklySchedule, WeeklyScheduleService } from "@mbe/types";
import { WEEK_DISPLAY_ORDER } from "./quick-setup-draft.js";

/**
 * The calendar's regular-week line (`ux.md` F-CAL), read from the V2 weekly schedule rows.
 * Pure, no React. Weekdays are stored indexes (0 = Sunday), Monday first.
 */

export interface LineHours {
  readonly opensAt: number;
  readonly lastSeatingAt: number;
  readonly closesAt: number;
}

export interface HoursChange extends LineHours {
  readonly weekdays: readonly number[];
}

export interface RegularWeekLineService extends LineHours {
  readonly venueServiceId: string;
  readonly name: string;
  /** Every weekday the service runs, Monday first. */
  readonly days: readonly number[];
  /** Where its hours differ from its base hours. */
  readonly changes: readonly HoursChange[];
}

export interface RegularWeekLine {
  readonly services: readonly RegularWeekLineService[];
  /** Every service runs the same days with the same hours: no Details disclosure. */
  readonly uniform: boolean;
}

const NONE: RegularWeekLine = { services: [], uniform: true };

/**
 * The weekly schedule in force on `today` (a service date): an active `use_schedule` exception
 * overrides the default schedule; otherwise the default schedule runs.
 */
function inForce(config: AvailabilityConfigV2, today: string): WeeklySchedule | undefined {
  const covering = config.dateExceptions
    .filter(
      (ex): ex is Extract<typeof ex, { kind: "use_schedule" }> =>
        !ex.deletedAt &&
        ex.kind === "use_schedule" &&
        ex.startsOn <= today &&
        (ex.endsOn == null || ex.endsOn >= today)
    )
    // Dated changes nest, never cross, so the narrowest starts last, then ends first.
    .sort(
      (a, b) =>
        b.startsOn.localeCompare(a.startsOn) ||
        (a.endsOn ?? "9999").localeCompare(b.endsOn ?? "9999")
    )[0];
  if (covering) {
    const matched = config.weeklySchedules.find(
      (s) => s.id === covering.scheduleId && !s.archivedAt
    );
    if (matched) return matched;
  }
  return config.weeklySchedules.find((s) => s.isDefault && !s.archivedAt);
}

const hoursKey = (r: Pick<WeeklyScheduleService, "opensAt" | "lastSeatingAt" | "closesAt">) =>
  `${r.opensAt}:${r.lastSeatingAt}:${r.closesAt}`;

export function regularWeekLine(config: AvailabilityConfigV2, today: string): RegularWeekLine {
  const schedule = inForce(config, today);
  if (!schedule) return NONE;
  const rows = config.weeklyScheduleServices.filter((r) => r.weeklyScheduleId === schedule.id);
  const byService = new Map<string, WeeklyScheduleService[]>();
  for (const row of rows) {
    const list = byService.get(row.venueServiceId) ?? [];
    list.push(row);
    byService.set(row.venueServiceId, list);
  }
  const meta = new Map(config.venueServices.map((vs) => [vs.id, vs]));
  const ordered = [...byService.keys()].sort(
    (a, b) => (meta.get(a)?.position ?? 0) - (meta.get(b)?.position ?? 0)
  );

  const services = ordered.flatMap((venueServiceId): RegularWeekLineService[] => {
    const name = meta.get(venueServiceId)?.name;
    const svcRows = byService.get(venueServiceId) ?? [];
    if (name === undefined || svcRows.length === 0) return [];
    const groups = new Map<string, { hours: LineHours; weekdays: number[] }>();
    for (const r of svcRows) {
      const k = hoursKey(r);
      const existing = groups.get(k);
      if (existing) existing.weekdays.push(r.weekday);
      else
        groups.set(k, {
          hours: { opensAt: r.opensAt, lastSeatingAt: r.lastSeatingAt, closesAt: r.closesAt },
          weekdays: [r.weekday],
        });
    }
    const sorted = [...groups.values()].sort((a, b) => b.weekdays.length - a.weekdays.length);
    const base = sorted[0]!;
    return [
      {
        venueServiceId,
        name,
        opensAt: base.hours.opensAt,
        lastSeatingAt: base.hours.lastSeatingAt,
        closesAt: base.hours.closesAt,
        days: WEEK_DISPLAY_ORDER.filter((day) => svcRows.some((r) => r.weekday === day)),
        changes: sorted.slice(1).map((g) => ({
          weekdays: WEEK_DISPLAY_ORDER.filter((day) => g.weekdays.includes(day)),
          opensAt: g.hours.opensAt,
          lastSeatingAt: g.hours.lastSeatingAt,
          closesAt: g.hours.closesAt,
        })),
      },
    ];
  });
  const first = services[0]?.days.join();
  const uniform = services.every((s) => s.changes.length === 0 && s.days.join() === first);
  return { services, uniform };
}

/** What `line` runs on `weekday`, earliest first. */
export function lineHoursOn(
  line: RegularWeekLine,
  weekday: number
): readonly (LineHours & { readonly name: string })[] {
  return line.services
    .filter((s) => s.days.includes(weekday))
    .map((s) => ({ ...(s.changes.find((c) => c.weekdays.includes(weekday)) ?? s), name: s.name }))
    .sort((a, b) => a.opensAt - b.opensAt);
}

export interface UpcomingRegularWeek {
  /** The first day the change is in force. */
  readonly startsOn: string;
  /** Its last day for a period; `null` when it becomes the regular week. */
  readonly endsOn: string | null;
  /** The line as it will read on `startsOn`. */
  readonly line: RegularWeekLine;
}

/**
 * The next dated `use_schedule` transition after `today`, read as the line will read on its first
 * day. `null` when none is scheduled.
 */
export function upcomingRegularWeek(
  config: AvailabilityConfigV2,
  today: string
): UpcomingRegularWeek | null {
  const live = new Set(config.weeklySchedules.filter((s) => !s.archivedAt).map((s) => s.id));
  const next = config.dateExceptions
    .filter(
      (ex): ex is Extract<typeof ex, { kind: "use_schedule" }> =>
        !ex.deletedAt &&
        ex.kind === "use_schedule" &&
        live.has(ex.scheduleId) &&
        ex.startsOn > today
    )
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
  if (!next) return null;
  const line = regularWeekLine(config, next.startsOn);
  return line.services.length === 0
    ? null
    : { startsOn: next.startsOn, endsOn: next.endsOn ?? null, line };
}
