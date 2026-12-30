import {
  AvailabilityConfigV2Schema,
  isRealServiceDate,
  type AvailabilityBlock,
  type AvailabilityConfigV2,
  type DateException,
  type DateExceptionServiceV2,
} from "@mbe/types";
import { addDays, weekdayIndexOf } from "./civil-date.js";
import { formatMinute } from "./format-minute.js";
import { SCOPE_HORIZON_DAYS } from "./scope-reach.js";
import { WHOLE_DAY, type ServiceDate } from "./types.js";

/**
 * Cross-row and semantic validation for ADR-041 V2 venue availability configuration.
 *
 * Enforces:
 *   - Exactly one live default `WeeklySchedule`
 *   - Per-weekday service hours, seating, duplicate service, and overlap checks
 *   - Invariant E1: Laminar interval family on live `DateException`s (`exception_conflict`)
 *   - Invariant E2: At most one live open-ended `use_schedule` (`exception_conflict`)
 *   - Invariant E3: Metadata-only `different_hours`, single-date `pacingCap`,
 *     and `cannot_modify_closed_date`
 *   - Same-target overlapping `AvailabilityBlock` refusal (`block_conflict`), while
 *     allowing cross-target blocks (`venue` + `service` + `channel` + `section` + `table`)
 *     to coexist additively.
 *
 * Pure; never throws.
 */

export type ConfigIssueCodeV2 =
  | "invalid"
  | "no_default_schedule"
  | "multiple_default_schedules"
  | "unknown_schedule"
  | "close_before_open"
  | "last_seating_after_close"
  | "last_seating_before_open"
  | "seating_outside_service"
  | "duplicate_service_weekday"
  | "overlap"
  | "ends_before_start"
  | "window_ends_before_start"
  | "exception_conflict"
  | "cannot_modify_closed_date"
  | "different_hours_empty"
  | "pacing_cap_single_date_only"
  | "pacing_cap_different_hours_only"
  | "block_conflict"
  | "party_range_exceeds_venue_max";

export interface ValidateConfigV2Options {
  /** Venue-wide maximum party size (`Venue.settings.maxPartySize`); per-service `partyRange.max` may never exceed it (#12842). */
  venueMaxPartySize?: number | null;
}

export type SharedBlockTarget =
  | { targetKind: "venue" }
  | { targetKind: "service"; venueServiceId: string }
  | { targetKind: "channel"; channels: ("online" | "phone" | "waitlist")[] }
  | { targetKind: "section"; sectionId: string }
  | { targetKind: "table"; tableIds: string[] };

export interface ConfigIssueV2 {
  path: string;
  code: ConfigIssueCodeV2;
  message: string;
  weekday?: number;
  otherPath?: string;
  conflictWithId?: string;
  exceptionIds?: [string, string];
  blockIds?: [string, string];
  sharedTarget?: SharedBlockTarget;
  firstConflictDate?: ServiceDate;
  overlapWindow?: { from: number; to: number };
  /** `party_range_exceeds_venue_max`: the venue's largest party. */
  limit?: number;
}

type ServiceHours = Pick<
  DateExceptionServiceV2,
  "opensAt" | "lastSeatingAt" | "closesAt" | "seating"
>;

interface PathedService {
  path: string;
  hours: ServiceHours;
}

function issue(
  path: string,
  code: ConfigIssueCodeV2,
  message: string,
  extra: Partial<Omit<ConfigIssueV2, "path" | "code" | "message">> = {}
): ConfigIssueV2 {
  return { path, code, message, ...extra };
}

function formatPath(segments: readonly PropertyKey[]): string {
  return segments
    .map((s, i) => (typeof s === "number" ? `[${s}]` : `${i === 0 ? "" : "."}${String(s)}`))
    .join("");
}

function fixedSeatingIssues({ path, hours }: PathedService): ConfigIssueV2[] {
  if (!("fixed" in hours.seating)) return [];
  return hours.seating.fixed.flatMap((minute, k) =>
    minute < hours.opensAt || minute > hours.lastSeatingAt
      ? [
          issue(
            `${path}.seating.fixed[${k}]`,
            "seating_outside_service",
            "Seating times must fall between opening and last seating."
          ),
        ]
      : []
  );
}

function hoursIssues({ path, hours }: PathedService): ConfigIssueV2[] {
  const { opensAt, lastSeatingAt, closesAt } = hours;
  if (closesAt <= opensAt) {
    return [issue(`${path}.closesAt`, "close_before_open", "Closing time must be after opening.")];
  }
  if (lastSeatingAt > closesAt) {
    return [
      issue(
        `${path}.lastSeatingAt`,
        "last_seating_after_close",
        "Last seating can't be after closing."
      ),
    ];
  }
  if (lastSeatingAt < opensAt) {
    return [
      issue(
        `${path}.lastSeatingAt`,
        "last_seating_before_open",
        "Last seating can't be before opening."
      ),
    ];
  }
  return fixedSeatingIssues({ path, hours });
}

function overlapIssues(services: readonly PathedService[], weekday?: number): ConfigIssueV2[] {
  const sorted = services
    .filter(({ hours }) => hours.closesAt > hours.opensAt)
    .sort((a, b) => a.hours.opensAt - b.hours.opensAt);
  return sorted.flatMap((later, i) => {
    const earlier = sorted.slice(0, i).find((e) => e.hours.closesAt > later.hours.opensAt);
    if (!earlier) return [];
    const range = `${formatMinute(earlier.hours.opensAt)} – ${formatMinute(earlier.hours.closesAt)}`;
    return [
      issue(`${later.path}.opensAt`, "overlap", `Overlaps another service (${range}).`, {
        ...(weekday !== undefined ? { weekday } : {}),
        otherPath: `${earlier.path}.opensAt`,
      }),
    ];
  });
}

function defaultScheduleIssues(config: AvailabilityConfigV2): ConfigIssueV2[] {
  const defaults = config.weeklySchedules
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.isDefault && !s.archivedAt);
  if (defaults.length === 0) {
    return [
      issue("weeklySchedules", "no_default_schedule", "Choose one schedule as the default week."),
    ];
  }
  return defaults
    .slice(1)
    .map(({ i }) =>
      issue(
        `weeklySchedules[${i}].isDefault`,
        "multiple_default_schedules",
        "Only one schedule can be the default week."
      )
    );
}

function partyRangeIssues(
  rules: { partyRange?: { min?: number; max?: number } } | undefined,
  path: string,
  venueMaxPartySize: number | null | undefined
): ConfigIssueV2[] {
  const max = rules?.partyRange?.max;
  if (venueMaxPartySize != null && max != null && max > venueMaxPartySize) {
    return [
      issue(
        `${path}.rules.partyRange.max`,
        "party_range_exceeds_venue_max",
        `Party size maximum cannot exceed the venue maximum (${venueMaxPartySize}).`,
        { limit: venueMaxPartySize }
      ),
    ];
  }
  return [];
}

function weeklyScheduleServiceIssues(
  config: AvailabilityConfigV2,
  venueMaxPartySize?: number | null
): ConfigIssueV2[] {
  const issues: ConfigIssueV2[] = [];
  const byScheduleAndDay = new Map<
    string,
    { index: number; venueServiceId: string; hours: ServiceHours; weekday: number }[]
  >();

  for (let i = 0; i < config.weeklyScheduleServices.length; i++) {
    const row = config.weeklyScheduleServices[i]!;
    const path = `weeklyScheduleServices[${i}]`;
    issues.push(...hoursIssues({ path, hours: row }));
    issues.push(...partyRangeIssues(row.rules, path, venueMaxPartySize));
    const key = `${row.weeklyScheduleId}:${row.weekday}`;
    const list = byScheduleAndDay.get(key) ?? [];
    list.push({ index: i, venueServiceId: row.venueServiceId, hours: row, weekday: row.weekday });
    byScheduleAndDay.set(key, list);
  }

  for (const entries of byScheduleAndDay.values()) {
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.venueServiceId)) {
        issues.push(
          issue(
            `weeklyScheduleServices[${entry.index}].venueServiceId`,
            "duplicate_service_weekday",
            "A service can appear only once per weekday in a weekly schedule.",
            { weekday: entry.weekday }
          )
        );
      } else {
        seen.add(entry.venueServiceId);
      }
    }
    const weekday = entries[0]?.weekday;
    issues.push(
      ...overlapIssues(
        entries.map((e) => ({ path: `weeklyScheduleServices[${e.index}]`, hours: e.hours })),
        weekday
      )
    );
  }

  return issues;
}

/** Strict containment: I(inner) ⊂neq I(outer). Null endsOn represents +∞. */
export function intervalStrictlyContains(
  outer: { startsOn: ServiceDate; endsOn?: ServiceDate | null },
  inner: { startsOn: ServiceDate; endsOn?: ServiceDate | null }
): boolean {
  const oEnd = outer.endsOn ?? null;
  const iEnd = inner.endsOn ?? null;
  if (outer.startsOn === inner.startsOn && oEnd === iEnd) return false;
  if (outer.startsOn > inner.startsOn) return false;
  if (oEnd === null) return true;
  if (iEnd === null) return false;
  return iEnd <= oEnd;
}

function intervalsOverlapStart(
  a: { startsOn: ServiceDate; endsOn?: ServiceDate | null },
  b: { startsOn: ServiceDate; endsOn?: ServiceDate | null }
): ServiceDate | null {
  const start = a.startsOn >= b.startsOn ? a.startsOn : b.startsOn;
  const aEnd = a.endsOn ?? null;
  const bEnd = b.endsOn ?? null;
  const end = aEnd === null ? bEnd : bEnd === null ? aEnd : aEnd <= bEnd ? aEnd : bEnd;
  if (end !== null && start > end) return null;
  return start;
}

/**
 * Inspect raw input before Zod strips unknown properties on discriminated union
 * branches (e.g. `pacingCap` supplied on a `closed` or `use_schedule` exception).
 */
function rawExceptionFieldIssues(input: unknown): ConfigIssueV2[] {
  if (typeof input !== "object" || input === null || !("dateExceptions" in input)) return [];
  const rawExceptions = (input as { dateExceptions?: unknown }).dateExceptions;
  if (!Array.isArray(rawExceptions)) return [];
  const out: ConfigIssueV2[] = [];
  for (let i = 0; i < rawExceptions.length; i++) {
    const raw = rawExceptions[i];
    if (typeof raw !== "object" || raw === null) continue;
    const rec = raw as Record<string, unknown>;
    if (rec.deletedAt != null) continue;
    if (rec.kind !== "different_hours" && rec.pacingCap != null) {
      out.push(
        issue(
          `dateExceptions[${i}].pacingCap`,
          "pacing_cap_different_hours_only",
          "Pacing cap is only valid on a single-date different_hours exception."
        )
      );
    }
  }
  return out;
}

function dateExceptionIssues(
  config: AvailabilityConfigV2,
  venueMaxPartySize?: number | null
): ConfigIssueV2[] {
  const issues: ConfigIssueV2[] = [];
  const liveSchedules = new Set(
    config.weeklySchedules.filter((s) => !s.archivedAt).map((s) => s.id)
  );
  const live: { index: number; exc: DateException }[] = [];

  for (let i = 0; i < config.dateExceptions.length; i++) {
    const exc = config.dateExceptions[i]!;
    if (exc.deletedAt != null) continue;
    live.push({ index: i, exc });

    const validStart = isRealServiceDate(exc.startsOn);
    if (!validStart) {
      issues.push(
        issue(
          `dateExceptions[${i}].startsOn`,
          "invalid",
          "Start date must be a real calendar date (YYYY-MM-DD)."
        )
      );
    }

    const validEnd = exc.endsOn == null || isRealServiceDate(exc.endsOn);
    if (!validEnd) {
      issues.push(
        issue(
          `dateExceptions[${i}].endsOn`,
          "invalid",
          "End date must be a real calendar date (YYYY-MM-DD)."
        )
      );
    }

    if (validStart && validEnd && exc.endsOn != null && exc.endsOn < exc.startsOn) {
      issues.push(
        issue(
          `dateExceptions[${i}].endsOn`,
          "ends_before_start",
          "The end date can't be before the start date."
        )
      );
    }

    if (exc.kind === "use_schedule" && !liveSchedules.has(exc.scheduleId)) {
      issues.push(
        issue(
          `dateExceptions[${i}].scheduleId`,
          "unknown_schedule",
          "The referenced weekly schedule does not exist or is archived."
        )
      );
    }

    if (exc.kind === "different_hours") {
      if (exc.services != null) {
        const pathed = exc.services.services.map((s, j) => ({
          path: `dateExceptions[${i}].services.services[${j}]`,
          hours: s,
        }));
        issues.push(...pathed.flatMap(hoursIssues), ...overlapIssues(pathed));
        for (let j = 0; j < exc.services.services.length; j++) {
          const svc = exc.services.services[j]!;
          issues.push(
            ...partyRangeIssues(
              svc.rules,
              `dateExceptions[${i}].services.services[${j}]`,
              venueMaxPartySize
            )
          );
        }
      } else if (exc.pacingCap == null && exc.bookingOpensAt == null) {
        issues.push(
          issue(
            `dateExceptions[${i}].services`,
            "different_hours_empty",
            "A different_hours exception without services must set pacingCap or bookingOpensAt."
          )
        );
      }

      if (exc.pacingCap != null && exc.endsOn !== exc.startsOn) {
        issues.push(
          issue(
            `dateExceptions[${i}].pacingCap`,
            "pacing_cap_single_date_only",
            "Pacing cap is only valid on a single-date different_hours exception."
          )
        );
      }
    }
  }

  // Filter to valid intervals for pairwise laminar checks.
  const validIntervals = live.filter(
    ({ exc }) =>
      isRealServiceDate(exc.startsOn) &&
      (exc.endsOn == null || (isRealServiceDate(exc.endsOn) && exc.endsOn >= exc.startsOn))
  );

  // Invariants E1 (laminar family) and E2 (at most one open-ended use_schedule).
  for (let bIdx = 0; bIdx < validIntervals.length; bIdx++) {
    const b = validIntervals[bIdx]!;
    for (let aIdx = 0; aIdx < bIdx; aIdx++) {
      const a = validIntervals[aIdx]!;
      const overlapStart = intervalsOverlapStart(a.exc, b.exc);
      if (overlapStart === null) continue;

      const bothOpenEnded = a.exc.endsOn == null && b.exc.endsOn == null;
      const strictlyNested =
        !bothOpenEnded &&
        (intervalStrictlyContains(a.exc, b.exc) || intervalStrictlyContains(b.exc, a.exc));

      if (!strictlyNested) {
        const message = bothOpenEnded
          ? "Only one open-ended schedule switch is allowed."
          : "Date exceptions cannot have identical or partially overlapping date ranges.";
        issues.push(
          issue(`dateExceptions[${b.index}]`, "exception_conflict", message, {
            conflictWithId: a.exc.id,
            exceptionIds: [a.exc.id, b.exc.id],
            firstConflictDate: overlapStart,
          })
        );
      }
    }
  }

  // Invariant E3: services: null different_hours cannot sit directly inside a closed exception.
  for (const entry of validIntervals) {
    const { exc, index } = entry;
    if (exc.kind !== "different_hours" || exc.services != null) continue;
    const enclosing = validIntervals
      .map((other) => other.exc)
      .filter((outer) => outer.id !== exc.id && intervalStrictlyContains(outer, exc))
      .sort((x, y) => {
        // Narrowest enclosing interval first.
        if (intervalStrictlyContains(y, x)) return -1;
        if (intervalStrictlyContains(x, y)) return 1;
        return 0;
      });
    const nextOuter = enclosing[0];
    if (nextOuter?.kind === "closed") {
      issues.push(
        issue(
          `dateExceptions[${index}]`,
          "cannot_modify_closed_date",
          "Cannot apply a metadata-only hours exception to a closed date.",
          {
            conflictWithId: nextOuter.id,
            firstConflictDate: exc.startsOn,
          }
        )
      );
    }
  }

  return issues;
}

/** Whether a live AvailabilityBlock covers civil date `date`. */
export function blockCoversDate(block: AvailabilityBlock, date: ServiceDate): boolean {
  if (block.deletedAt != null) return false;
  if (block.source === "tonight" || block.expiresAt != null) {
    return block.startsOn === date;
  }
  if (date < block.startsOn) return false;
  if (block.endsOn != null && date > block.endsOn) return false;
  if (block.repeatWeekdays.length > 0 && !block.repeatWeekdays.includes(weekdayIndexOf(date))) {
    return false;
  }
  if (block.excludedDates.includes(date)) return false;
  return true;
}

function blockEffectiveEnd(block: AvailabilityBlock): ServiceDate | null {
  if (block.source === "tonight" || block.expiresAt != null) return block.startsOn;
  return block.endsOn ?? null;
}

function blockTableIdSet(
  block: AvailabilityBlock,
  joinMap: ReadonlyMap<string, readonly string[]>
): string[] {
  if (block.targetKind !== "table") return [];
  const merged = new Set<string>([...block.tableIds, ...(joinMap.get(block.id) ?? [])]);
  return [...merged].sort();
}

export function sharedBlockTarget(
  a: AvailabilityBlock,
  b: AvailabilityBlock,
  joinMap: ReadonlyMap<string, readonly string[]>
): SharedBlockTarget | null {
  if (a.targetKind !== b.targetKind) return null;
  switch (a.targetKind) {
    case "venue":
      return { targetKind: "venue" };
    case "service":
      return b.targetKind === "service" && a.venueServiceId === b.venueServiceId
        ? { targetKind: "service", venueServiceId: a.venueServiceId }
        : null;
    case "channel": {
      if (b.targetKind !== "channel") return null;
      const shared = a.channels.filter((ch) => b.channels.includes(ch));
      return shared.length > 0 ? { targetKind: "channel", channels: shared } : null;
    }
    case "section":
      return b.targetKind === "section" && a.sectionId === b.sectionId
        ? { targetKind: "section", sectionId: a.sectionId }
        : null;
    case "table": {
      if (b.targetKind !== "table") return null;
      const aSet = blockTableIdSet(a, joinMap);
      const bSet = new Set(blockTableIdSet(b, joinMap));
      const shared = aSet.filter((id) => bSet.has(id));
      return shared.length > 0 ? { targetKind: "table", tableIds: shared } : null;
    }
  }
}

export function blockOverlapWindow(
  a: AvailabilityBlock,
  b: AvailabilityBlock
): { from: number; to: number } | null {
  const wA = a.window ?? WHOLE_DAY;
  const wB = b.window ?? WHOLE_DAY;
  const from = Math.max(wA.from, wB.from);
  const to = Math.min(wA.to, wB.to);
  return from < to ? { from, to } : null;
}

export function firstSharedBlockDate(
  a: AvailabilityBlock,
  b: AvailabilityBlock
): ServiceDate | null {
  const start = a.startsOn >= b.startsOn ? a.startsOn : b.startsOn;
  const aEnd = blockEffectiveEnd(a);
  const bEnd = blockEffectiveEnd(b);
  const rawEnd = aEnd === null ? bEnd : bEnd === null ? aEnd : aEnd <= bEnd ? aEnd : bEnd;
  if (rawEnd !== null && start > rawEnd) return null;

  const cap = addDays(start, SCOPE_HORIZON_DAYS);
  const limit = rawEnd !== null && rawEnd < cap ? rawEnd : cap;

  // Fast path: no weekday filters and no excluded dates.
  if (
    a.repeatWeekdays.length === 0 &&
    b.repeatWeekdays.length === 0 &&
    a.excludedDates.length === 0 &&
    b.excludedDates.length === 0
  ) {
    return start <= limit ? start : null;
  }

  for (let d = start; d <= limit; d = addDays(d, 1)) {
    if (blockCoversDate(a, d) && blockCoversDate(b, d)) return d;
  }
  return null;
}

function buildBlockTableMap(config: AvailabilityConfigV2): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of config.availabilityBlockTables) {
    const list = map.get(row.blockId) ?? [];
    list.push(row.tableId);
    map.set(row.blockId, list);
  }
  return map;
}

function availabilityBlockIssues(config: AvailabilityConfigV2): ConfigIssueV2[] {
  const issues: ConfigIssueV2[] = [];
  const joinMap = buildBlockTableMap(config);
  const live: { index: number; block: AvailabilityBlock }[] = [];

  for (let i = 0; i < config.availabilityBlocks.length; i++) {
    const block = config.availabilityBlocks[i]!;
    if (block.deletedAt != null) continue;
    live.push({ index: i, block });

    const validStart = isRealServiceDate(block.startsOn);
    if (!validStart) {
      issues.push(
        issue(
          `availabilityBlocks[${i}].startsOn`,
          "invalid",
          "Start date must be a real calendar date (YYYY-MM-DD)."
        )
      );
    }

    const validEnd = block.endsOn == null || isRealServiceDate(block.endsOn);
    if (!validEnd) {
      issues.push(
        issue(
          `availabilityBlocks[${i}].endsOn`,
          "invalid",
          "End date must be a real calendar date (YYYY-MM-DD)."
        )
      );
    }

    for (let j = 0; j < block.excludedDates.length; j++) {
      if (!isRealServiceDate(block.excludedDates[j]!)) {
        issues.push(
          issue(
            `availabilityBlocks[${i}].excludedDates[${j}]`,
            "invalid",
            "Excluded date must be a real calendar date (YYYY-MM-DD)."
          )
        );
      }
    }

    if (validStart && validEnd && block.endsOn != null && block.endsOn < block.startsOn) {
      issues.push(
        issue(
          `availabilityBlocks[${i}].endsOn`,
          "ends_before_start",
          "The end date can't be before the start date."
        )
      );
    }

    if (block.window != null && block.window.to <= block.window.from) {
      issues.push(
        issue(
          `availabilityBlocks[${i}].window.to`,
          "window_ends_before_start",
          "The end time must be after the start time."
        )
      );
    }
  }

  const validBlocks = live.filter(
    ({ block }) =>
      isRealServiceDate(block.startsOn) &&
      (block.endsOn == null ||
        (isRealServiceDate(block.endsOn) && block.endsOn >= block.startsOn)) &&
      (block.window == null || block.window.to > block.window.from)
  );

  for (let bIdx = 0; bIdx < validBlocks.length; bIdx++) {
    const b = validBlocks[bIdx]!;
    for (let aIdx = 0; aIdx < bIdx; aIdx++) {
      const a = validBlocks[aIdx]!;
      const shared = sharedBlockTarget(a.block, b.block, joinMap);
      if (!shared) continue;
      const overlapWindow = blockOverlapWindow(a.block, b.block);
      if (!overlapWindow) continue;
      const firstDate = firstSharedBlockDate(a.block, b.block);
      if (firstDate === null) continue;

      issues.push(
        issue(
          `availabilityBlocks[${b.index}]`,
          "block_conflict",
          `Overlaps another block on the same target starting ${firstDate}.`,
          {
            conflictWithId: a.block.id,
            blockIds: [a.block.id, b.block.id],
            sharedTarget: shared,
            firstConflictDate: firstDate,
            overlapWindow,
          }
        )
      );
    }
  }

  return issues;
}

export function validateConfigV2(
  input: unknown,
  options?: ValidateConfigV2Options
): ConfigIssueV2[] {
  const rawIssues = rawExceptionFieldIssues(input);
  const parsed = AvailabilityConfigV2Schema.safeParse(input);
  if (!parsed.success) {
    return [
      ...rawIssues,
      ...parsed.error.issues.map((i) => issue(formatPath(i.path), "invalid", i.message)),
    ];
  }
  const config = parsed.data;
  const venueMax = options?.venueMaxPartySize;
  return [
    ...rawIssues,
    ...defaultScheduleIssues(config),
    ...weeklyScheduleServiceIssues(config, venueMax),
    ...dateExceptionIssues(config, venueMax),
    ...availabilityBlockIssues(config),
  ];
}
