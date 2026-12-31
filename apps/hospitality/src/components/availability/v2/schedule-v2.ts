import { addDays } from "@mbe/availability";
import type {
  AvailabilityConfigV2,
  DateException,
  ServiceRulesV2,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";

/** Display order: Monday (1) through Sunday (0). */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export interface ScheduleMatrixRow {
  readonly venueServiceId: string;
  readonly name: string;
  readonly position: number;
  /** Indexed by weekday `0` (Sun) .. `6` (Sat). */
  readonly days: Record<number, WeeklyScheduleService | null>;
}

export type WeekdayServicePatch = Omit<
  WeeklyScheduleService,
  "id" | "weeklyScheduleId" | "venueServiceId" | "weekday"
>;

export function getDefaultSchedule(config: AvailabilityConfigV2): WeeklySchedule | null {
  return config.weeklySchedules.find((s) => s.isDefault && !s.archivedAt) ?? null;
}

export function getAlternateSchedules(config: AvailabilityConfigV2): WeeklySchedule[] {
  return config.weeklySchedules.filter((s) => !s.isDefault && !s.archivedAt);
}

/** Builds a 7-day service matrix directly from `WeeklyScheduleService` rows. */
export function buildDefaultMatrix(
  config: AvailabilityConfigV2,
  weeklyScheduleId: string
): ScheduleMatrixRow[] {
  const activeServices = config.venueServices
    .filter((s) => !s.archivedAt)
    .sort((a, b) => a.position - b.position);

  const byKey = new Map<string, WeeklyScheduleService>();
  for (const row of config.weeklyScheduleServices) {
    if (row.weeklyScheduleId === weeklyScheduleId) {
      byKey.set(`${row.venueServiceId}:${row.weekday}`, row);
    }
  }

  return activeServices.map((svc) => {
    const days: Record<number, WeeklyScheduleService | null> = {};
    for (let d = 0; d <= 6; d++) {
      days[d] = byKey.get(`${svc.id}:${d}`) ?? null;
    }
    return { venueServiceId: svc.id, name: svc.name, position: svc.position, days };
  });
}

/** Returns a new service-row array with the target `(schedule, service, weekday)` updated or removed. */
/** The days of one service that share their hours and rules, or that have none (`service: null`). */
export interface ServiceDayGroup {
  /** In display order, Monday first. */
  readonly weekdays: readonly number[];
  readonly service: WeeklyScheduleService | null;
}

/** Everything staff can set on a day, whatever order its keys were stored in. */
const daySettings = (row: WeeklyScheduleService) =>
  JSON.stringify(
    [
      row.opensAt,
      row.lastSeatingAt,
      row.closesAt,
      row.seating,
      [...row.bookingTypes].sort(),
      row.rules ?? null,
    ],
    (_key, value: unknown) =>
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
        : value
  );

/** One service's week as rows of equal days, by first day, with the days it does not run last. */
export function groupServiceDays(
  days: Readonly<Record<number, WeeklyScheduleService | null>>
): ServiceDayGroup[] {
  const groups = new Map<string, { weekdays: number[]; service: WeeklyScheduleService }>();
  const without: number[] = [];
  for (const weekday of WEEKDAY_ORDER) {
    const service = days[weekday];
    if (!service) {
      without.push(weekday);
      continue;
    }
    const key = daySettings(service);
    const group = groups.get(key);
    if (group) group.weekdays.push(weekday);
    else groups.set(key, { weekdays: [weekday], service });
  }
  return [...groups.values(), ...(without.length ? [{ weekdays: without, service: null }] : [])];
}

export function upsertWeekdayService(
  rows: readonly WeeklyScheduleService[],
  weeklyScheduleId: string,
  venueServiceId: string,
  weekday: number,
  patch: WeekdayServicePatch | null,
  newId: () => string
): WeeklyScheduleService[] {
  const existing = rows.find(
    (r) =>
      r.weeklyScheduleId === weeklyScheduleId &&
      r.venueServiceId === venueServiceId &&
      r.weekday === weekday
  );
  if (patch === null) {
    return rows.filter((r) => r !== existing);
  }
  const nextRow: WeeklyScheduleService = {
    id: existing?.id ?? newId(),
    weeklyScheduleId,
    venueServiceId,
    weekday,
    opensAt: patch.opensAt,
    lastSeatingAt: patch.lastSeatingAt,
    closesAt: patch.closesAt,
    seating: patch.seating,
    bookingTypes: patch.bookingTypes,
    ...(patch.rules !== undefined ? { rules: patch.rules } : {}),
  };
  if (!existing) return [...rows, nextRow];
  return rows.map((r) => (r === existing ? nextRow : r));
}

/** One person's unsaved edits to the service rows, apart from the rows they were made on. */
export interface ServiceRowEdits {
  readonly changed: WeeklyScheduleService[];
  readonly removedIds: string[];
}

/** What `edited` changes in `stored`, or null when nothing differs. */
export function serviceRowEdits(
  stored: readonly WeeklyScheduleService[],
  edited: readonly WeeklyScheduleService[]
): ServiceRowEdits | null {
  const storedById = new Map(stored.map((row) => [row.id, row]));
  const keptIds = new Set(edited.map((row) => row.id));
  const changed = edited.filter(
    (row) => JSON.stringify(storedById.get(row.id)) !== JSON.stringify(row)
  );
  const removedIds = stored.filter((row) => !keptIds.has(row.id)).map((row) => row.id);
  return changed.length === 0 && removedIds.length === 0 ? null : { changed, removedIds };
}

const slotOf = (row: WeeklyScheduleService) =>
  `${row.weeklyScheduleId}:${row.venueServiceId}:${row.weekday}`;

/**
 * `stored` with the edits made on it: rows stored since the edits began stay as they are. A slot
 * holds one row, so an edit whose slot someone else has filled since is written to their row.
 */
export function applyServiceRowEdits(
  stored: readonly WeeklyScheduleService[],
  edits: ServiceRowEdits
): WeeklyScheduleService[] {
  const removed = new Set(edits.removedIds);
  const changed = new Map(edits.changed.map((row) => [slotOf(row), row]));
  const kept = stored.filter((row) => !removed.has(row.id));
  const filled = new Set(kept.map(slotOf));
  return [
    ...kept.map((row) => ({ ...(changed.get(slotOf(row)) ?? row), id: row.id })),
    ...edits.changed.filter((row) => !filled.has(slotOf(row))),
  ];
}

export interface FutureRegularTransitionInput {
  readonly config: AvailabilityConfigV2;
  readonly name: string;
  readonly startsOn: string;
  readonly servicesFrom: string;
  readonly newScheduleId: string;
  readonly newExceptionId: string;
  readonly newServiceRowId: () => string;
}

/**
 * Builds the atomic upsert payload for "Apply starting on a date…":
 * creates a new named `WeeklySchedule`, clones services from `servicesFrom`,
 * creates an open-ended `use_schedule` `DateException`, and end-dates any
 * existing live open-ended `use_schedule` on `startsOn - 1` (Invariant E2).
 */
export function buildFutureRegularTransition(input: FutureRegularTransitionInput): {
  weeklySchedules: WeeklySchedule[];
  weeklyScheduleServices: WeeklyScheduleService[];
  dateExceptions: DateException[];
} {
  const { config, name, startsOn, servicesFrom, newScheduleId, newExceptionId, newServiceRowId } =
    input;
  const newSchedule: WeeklySchedule = { id: newScheduleId, name: name.trim(), isDefault: false };
  const clonedServices: WeeklyScheduleService[] = config.weeklyScheduleServices
    .filter((r) => r.weeklyScheduleId === servicesFrom)
    .map((r) => ({ ...r, id: newServiceRowId(), weeklyScheduleId: newScheduleId }));

  const dateExceptions: DateException[] = [];
  const endDate = addDays(startsOn, -1);
  for (const ex of config.dateExceptions) {
    if (
      !ex.deletedAt &&
      ex.kind === "use_schedule" &&
      (ex.endsOn === null || ex.endsOn === undefined) &&
      ex.startsOn < startsOn
    ) {
      dateExceptions.push({ ...ex, endsOn: endDate });
    }
  }
  dateExceptions.push({
    id: newExceptionId,
    kind: "use_schedule",
    startsOn,
    endsOn: null,
    scheduleId: newScheduleId,
    source: "manual",
  });

  return {
    weeklySchedules: [newSchedule],
    weeklyScheduleServices: clonedServices,
    dateExceptions,
  };
}

/** Duplicates an alternate or default schedule with all of its weekday services and rules. */
export function duplicateWeeklySchedule(
  config: AvailabilityConfigV2,
  sourceScheduleId: string,
  newName: string,
  newScheduleId: string,
  newServiceRowId: () => string
): { schedule: WeeklySchedule; services: WeeklyScheduleService[] } {
  const schedule: WeeklySchedule = { id: newScheduleId, name: newName.trim(), isDefault: false };
  const services = config.weeklyScheduleServices
    .filter((r) => r.weeklyScheduleId === sourceScheduleId)
    .map((r) => ({
      ...r,
      id: newServiceRowId(),
      weeklyScheduleId: newScheduleId,
      ...(r.rules ? { rules: { ...r.rules } satisfies ServiceRulesV2 } : {}),
    }));
  return { schedule, services };
}

/** Live `DateException`s referencing a given schedule (used to guard schedule deletion). */
export function scheduleReferences(
  exceptions: readonly DateException[],
  scheduleId: string
): DateException[] {
  return exceptions.filter(
    (ex) => !ex.deletedAt && ex.kind === "use_schedule" && ex.scheduleId === scheduleId
  );
}

export interface CompareDayRow {
  readonly weekday: number;
  readonly bySchedule: Record<string, WeeklyScheduleService | null>;
}

/** Builds a 7-day comparison grid for one `VenueService` across selected schedules. */
export function compareSchedules(
  config: AvailabilityConfigV2,
  venueServiceId: string,
  schedules: readonly WeeklySchedule[]
): CompareDayRow[] {
  return WEEKDAY_ORDER.map((weekday) => {
    const bySchedule: Record<string, WeeklyScheduleService | null> = {};
    for (const schedule of schedules) {
      bySchedule[schedule.id] =
        config.weeklyScheduleServices.find(
          (r) =>
            r.weeklyScheduleId === schedule.id &&
            r.venueServiceId === venueServiceId &&
            r.weekday === weekday
        ) ?? null;
    }
    return { weekday, bySchedule };
  });
}
