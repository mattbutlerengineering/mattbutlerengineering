import {
  ARCHIVED_ON_REMOVE_V2,
  applyChangesV2,
  expandSectionBlocks,
  regularScheduleOn,
  validateConfigV2,
  type AvailabilityConfigV2WithExpandedBlocks,
  type ConfigIssueV2,
} from "@mbe/availability";
import type {
  AvailabilityChangeDetail,
  AvailabilityConfigV2,
  AvailabilityConfigV2Changes,
} from "@mbe/types";
import { NO_SECTIONS, type SectionIndex } from "./section-index.js";

export interface ReferenceIssue {
  path: string;
  code: string;
  message: string;
}

/**
 * Pure half of a V2 config save (ADR-041 Stage 4, #12838): apply row operations,
 * enforce laminar date exceptions and non-overlapping same-target blocks via
 * `validateConfigV2`, validate venue-owned foreign references, and compute the
 * diff and `version: 2` inverse.
 */

export type ConfigTableV2 =
  | "venueServices"
  | "weeklySchedules"
  | "weeklyScheduleServices"
  | "dateExceptions"
  | "availabilityBlocks";

export const CONFIG_TABLES_V2: readonly ConfigTableV2[] = [
  "venueServices",
  "weeklySchedules",
  "weeklyScheduleServices",
  "dateExceptions",
  "availabilityBlocks",
];

type RowV2<T extends ConfigTableV2> = AvailabilityConfigV2[T][number];
export type RowsByTableV2 = { [T in ConfigTableV2]: AvailabilityConfigV2[T] };
export type IdsByTableV2 = Record<ConfigTableV2, string[]>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Section blocks carry derived `tableIds` from live membership; strip before diffing. */
function withoutDerivedV2(row: unknown): unknown {
  if (
    row === null ||
    typeof row !== "object" ||
    !("targetKind" in row) ||
    (row as { targetKind?: unknown }).targetKind !== "section"
  ) {
    return row;
  }
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== "tableIds"));
}

const samePlannedRowV2 = (a: unknown, b: unknown): boolean =>
  canonical(withoutDerivedV2(a)) === canonical(withoutDerivedV2(b));

export interface ConfigDiffV2 {
  create: RowsByTableV2;
  update: RowsByTableV2;
  remove: IdsByTableV2;
}

function diffTableV2<T extends ConfigTableV2>(
  stored: AvailabilityConfigV2[T],
  next: AvailabilityConfigV2[T]
) {
  const before = new Map((stored as RowV2<T>[]).map((r) => [r.id, r]));
  const after = new Set((next as RowV2<T>[]).map((r) => r.id));
  const nextRows = next as RowV2<T>[];
  return {
    create: nextRows.filter((r) => !before.has(r.id)) as AvailabilityConfigV2[T],
    update: nextRows.filter(
      (r) => before.has(r.id) && !samePlannedRowV2(before.get(r.id), r)
    ) as AvailabilityConfigV2[T],
    remove: (stored as RowV2<T>[]).filter((r) => !after.has(r.id)).map((r) => r.id),
  };
}

export function diffConfigV2(
  stored: AvailabilityConfigV2,
  next: AvailabilityConfigV2
): ConfigDiffV2 {
  const tables = Object.fromEntries(
    CONFIG_TABLES_V2.map((t) => [t, diffTableV2(stored[t], next[t])])
  ) as { [T in ConfigTableV2]: ReturnType<typeof diffTableV2<T>> };
  for (const table of ARCHIVED_ON_REMOVE_V2) {
    if (tables[table].remove.length > 0) throw new Error(`${table} rows cannot be dropped`);
  }
  const pick = <K extends "create" | "update" | "remove">(k: K) =>
    Object.fromEntries(CONFIG_TABLES_V2.map((t) => [t, tables[t][k]]));
  return {
    create: pick("create") as RowsByTableV2,
    update: pick("update") as RowsByTableV2,
    remove: pick("remove") as IdsByTableV2,
  };
}

/** Undo payload written to `availability_changes.inverse` for V2 saves (ADR-041 §6). */
export interface ConfigInverseV2 {
  version: 2;
  restore: RowsByTableV2;
  remove: IdsByTableV2;
  operatingHours: unknown;
}

export function inverseOfV2(
  stored: AvailabilityConfigV2,
  diff: ConfigDiffV2,
  operatingHours: unknown
): ConfigInverseV2 {
  const restore = Object.fromEntries(
    CONFIG_TABLES_V2.map((t) => {
      const touched = new Set([
        ...(diff.update[t] as { id: string }[]).map((r) => r.id),
        ...diff.remove[t],
      ]);
      return [t, (stored[t] as { id: string }[]).filter((r) => touched.has(r.id))];
    })
  ) as RowsByTableV2;
  const remove = Object.fromEntries(
    CONFIG_TABLES_V2.map((t) => [t, (diff.create[t] as { id: string }[]).map((r) => r.id)])
  ) as IdsByTableV2;
  return { version: 2, restore, remove, operatingHours: operatingHours ?? null };
}

export function affectedRangeV2(
  stored: AvailabilityConfigV2,
  diff: ConfigDiffV2,
  today: string
): { from: string | null; to: string | null } {
  const weekTouched = (
    ["venueServices", "weeklySchedules", "weeklyScheduleServices"] as const
  ).some((t) => diff.create[t].length + diff.update[t].length + diff.remove[t].length > 0);
  if (weekTouched) return { from: today, to: null };

  const removedExc = new Set(diff.remove.dateExceptions);
  const updatedExc = new Set(diff.update.dateExceptions.map((r) => r.id));
  const removedBlk = new Set(diff.remove.availabilityBlocks);
  const updatedBlk = new Set(diff.update.availabilityBlocks.map((r) => r.id));

  const dated: Array<{ startsOn: string; endsOn?: string | null }> = [
    ...diff.create.dateExceptions,
    ...diff.update.dateExceptions,
    ...stored.dateExceptions.filter((r) => removedExc.has(r.id) || updatedExc.has(r.id)),
    ...diff.create.availabilityBlocks,
    ...diff.update.availabilityBlocks,
    ...stored.availabilityBlocks.filter((r) => removedBlk.has(r.id) || updatedBlk.has(r.id)),
  ];
  if (dated.length === 0) return { from: null, to: null };
  const from = dated.map((r) => r.startsOn).sort()[0]!;
  const to = dated.some((r) => r.endsOn == null)
    ? null
    : dated
        .map((r) => r.endsOn as string)
        .sort()
        .at(-1)!;
  return { from, to };
}

/** Verifies every schedule, service, section and table referenced in V2 rows belongs to the venue. */
export function referenceIssuesV2(
  config: AvailabilityConfigV2,
  venueTableIds: ReadonlySet<string>,
  venueSectionIds: ReadonlySet<string>
): ReferenceIssue[] {
  const schedules = new Set(config.weeklySchedules.map((s) => s.id));
  const services = new Set(config.venueServices.map((s) => s.id));
  const check = (path: string, id: string, known: ReadonlySet<string>): ReferenceIssue[] =>
    known.has(id)
      ? []
      : [{ path, code: "unknown_reference", message: "Refers to a row this venue does not have." }];

  return [
    ...config.weeklyScheduleServices.flatMap((s, i) => [
      ...check(`weeklyScheduleServices[${i}].weeklyScheduleId`, s.weeklyScheduleId, schedules),
      ...check(`weeklyScheduleServices[${i}].venueServiceId`, s.venueServiceId, services),
    ]),
    ...config.dateExceptions.flatMap((e, i) => [
      ...(e.kind === "use_schedule"
        ? check(`dateExceptions[${i}].scheduleId`, e.scheduleId, schedules)
        : []),
      ...(e.kind === "different_hours" && e.services
        ? e.services.services.flatMap((s, j) =>
            check(
              `dateExceptions[${i}].services.services[${j}].venueServiceId`,
              s.venueServiceId,
              services
            )
          )
        : []),
    ]),
    ...config.availabilityBlocks.flatMap((b, i) => {
      if (b.targetKind === "service") {
        return check(`availabilityBlocks[${i}].venueServiceId`, b.venueServiceId, services);
      }
      if (b.targetKind === "section") {
        return check(`availabilityBlocks[${i}].sectionId`, b.sectionId, venueSectionIds);
      }
      if (b.targetKind === "table") {
        return b.tableIds.flatMap((t, k) =>
          check(`availabilityBlocks[${i}].tableIds[${k}]`, t, venueTableIds)
        );
      }
      return [];
    }),
  ];
}

/** Restricts validation issues to rows created or updated by `diff`. */
export function touchedIssuesV2(
  issues: readonly (ConfigIssueV2 | ReferenceIssue)[],
  next: AvailabilityConfigV2,
  diff: ConfigDiffV2
): (ConfigIssueV2 | ReferenceIssue)[] {
  const touched = new Map<ConfigTableV2, Set<string>>();
  for (const table of CONFIG_TABLES_V2) {
    touched.set(
      table,
      new Set([
        ...(diff.create[table] as { id: string }[]).map((r) => r.id),
        ...(diff.update[table] as { id: string }[]).map((r) => r.id),
      ])
    );
  }
  const hasAnyTouched = [...touched.values()].some((s) => s.size > 0);
  if (!hasAnyTouched) return [];
  return issues.filter((issue) => {
    const match = issue.path.match(/^(\w+)\[(\d+)\]/);
    if (!match) return false;
    const table = match[1] as ConfigTableV2;
    const index = Number(match[2]);
    if (!CONFIG_TABLES_V2.includes(table)) return false;
    const row = (next[table] as { id: string }[])[index];
    if (row && touched.get(table)?.has(row.id)) return true;
    if ("conflictWithId" in issue && issue.conflictWithId) {
      return touched.get(table)?.has(issue.conflictWithId) ?? false;
    }
    return false;
  });
}

/** Each weekday of the regular week in force on `date`, as a string that changes with its hours. */
function regularWeekSignatures(config: AvailabilityConfigV2, date: string): string[] {
  const regular = regularScheduleOn(config, date);
  if (!regular) return new Array<string>(7).fill("[]");
  const live = new Set(config.venueServices.filter((v) => !v.archivedAt).map((v) => v.id));
  const rows = config.weeklyScheduleServices.filter(
    (r) => r.weeklyScheduleId === regular.id && live.has(r.venueServiceId)
  );
  return Array.from({ length: 7 }, (_, weekday) =>
    JSON.stringify(
      rows
        .filter((r) => r.weekday === weekday)
        .map((r) => [
          r.venueServiceId,
          r.opensAt,
          r.lastSeatingAt,
          r.closesAt,
          r.seating,
          [...r.bookingTypes].sort(),
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    )
  );
}

const countPart = (part: Record<string, readonly unknown[]>) =>
  Object.values(part).reduce((n, rows) => n + rows.length, 0);

export function configSavedDetailV2(
  diff: ConfigDiffV2,
  before: AvailabilityConfigV2,
  after: AvailabilityConfigV2,
  today: string
): AvailabilityChangeDetail {
  const rows = {
    added: countPart(diff.create),
    changed: countPart(diff.update),
    removed: countPart(diff.remove),
  };
  const was = regularWeekSignatures(before, today);
  const now = regularWeekSignatures(after, today);
  const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((d) => was[d] !== now[d]);
  if (weekdays.length === 0) return { code: "config_saved", ...rows };
  return { code: "regular_week_changed", startsOn: today, weekdays, ...rows };
}

export function normalizeConfigV2WithBlocks(
  config: AvailabilityConfigV2,
  sections: SectionIndex = NO_SECTIONS
): AvailabilityConfigV2WithExpandedBlocks {
  return {
    ...config,
    availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, sections.membership),
  };
}

export function settleDraftV2(input: {
  config: AvailabilityConfigV2;
  changes: AvailabilityConfigV2Changes;
  tableIds: ReadonlySet<string>;
  sections?: SectionIndex;
  venueMaxPartySize?: number | null;
  now: Date;
}): {
  next: AvailabilityConfigV2;
  expanded: AvailabilityConfigV2WithExpandedBlocks;
  issues: (ConfigIssueV2 | ReferenceIssue)[];
} {
  const sections = input.sections ?? NO_SECTIONS;
  const next = applyChangesV2(input.config, input.changes, input.now.toISOString());
  const expanded = normalizeConfigV2WithBlocks(next, sections);
  const issues: (ConfigIssueV2 | ReferenceIssue)[] = [
    ...validateConfigV2(next, { venueMaxPartySize: input.venueMaxPartySize ?? null }),
    ...referenceIssuesV2(next, input.tableIds, sections.ids),
  ];
  return { next, expanded, issues };
}
