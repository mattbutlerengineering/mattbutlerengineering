import { addDays, blockCoversDate, hasHoursOn } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2, DateException } from "@mbe/types";

export const WEEK_CHANGES_DAYS = 7;

/**
 * ADR-041 V2 week-change digest for `list_upcoming_changes`: schedule, service and
 * section names instead of ids, times as venue-local HH:MM. Pure.
 */

export type WeekChangeV2 =
  | { kind: "closure"; ruleId: string; dates: string[]; source: "exception" | "block" }
  | { kind: "reopen"; ruleId: string; date: string; source: "exception" | "block" }
  | { kind: "specialHours"; ruleId: string; dates: string[] }
  | { kind: "seasonalStarts"; scheduleId: string; date: string; ruleId: string }
  | { kind: "seasonalEnds"; scheduleId: string; date: string }
  | { kind: "regularHours"; scheduleId: string; date: string };

const MINUTES_IN_DAY = 1440;

const KIND_RANK: Record<WeekChangeV2["kind"], number> = {
  closure: 0,
  reopen: 1,
  specialHours: 2,
  seasonalStarts: 3,
  seasonalEnds: 4,
  regularHours: 5,
};

function clock(minute: number): string {
  const wall = minute % MINUTES_IN_DAY;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(wall / 60))}:${pad(wall % 60)}`;
}

const isLive = <T extends { deletedAt?: string | null; source?: string }>(row: T): boolean =>
  row.deletedAt == null && row.source !== "tonight";

const exceptionCovers = (exc: DateException, date: string): boolean =>
  exc.startsOn <= date && (exc.endsOn == null || date <= exc.endsOn);

const shutsVenueException = (exc: DateException): boolean => exc.kind === "closed";

const shutsVenueBlock = (block: AvailabilityBlock): boolean =>
  block.targetKind === "venue" && block.window == null;

/**
 * The first date in the week after a closure the venue has hours on, which may not be the next day
 * (#14836). It stops at a week, as the web list does: a venue with no hours would otherwise walk
 * every date since a closure that ended years ago.
 */
function firstReopenDate(
  config: AvailabilityConfigV2,
  endsOn: string,
  to: string,
  from: string,
  exceptions: readonly DateException[],
  blocks: readonly AvailabilityBlock[]
): string | null {
  const weekAfter = addDays(endsOn, WEEK_CHANGES_DAYS);
  if (weekAfter < from) return null;
  const limit = weekAfter < to ? weekAfter : to;
  for (let date = addDays(endsOn, 1); date <= limit; date = addDays(date, 1)) {
    const stillShut =
      exceptions.some((e) => shutsVenueException(e) && exceptionCovers(e, date)) ||
      blocks.some((b) => shutsVenueBlock(b) && blockCoversDate(b, date));
    if (!stillShut && hasHoursOn(config, date)) return date >= from ? date : null;
  }
  return null;
}

function firstActiveBlockDate(block: AvailabilityBlock, to: string): string | null {
  const limit = block.endsOn != null && block.endsOn < to ? block.endsOn : to;
  for (let date = block.startsOn; date <= limit; date = addDays(date, 1)) {
    if (blockCoversDate(block, date)) return date;
  }
  return null;
}

const firstDateOf = (c: WeekChangeV2) => ("dates" in c ? (c.dates[0] ?? "") : c.date);
const idOf = (c: WeekChangeV2) =>
  "ruleId" in c && c.ruleId != null ? c.ruleId : "scheduleId" in c ? c.scheduleId : "";

function compareChanges(a: WeekChangeV2, b: WeekChangeV2): number {
  return (
    firstDateOf(a).localeCompare(firstDateOf(b)) ||
    KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
    idOf(a).localeCompare(idOf(b))
  );
}

/**
 * Changes starting in `[from, from + days - 1]` from a V2 config, sorted by first
 * date then kind rank. Tonight entries and soft-deleted rows are excluded.
 */
export function weekChangesV2(
  config: AvailabilityConfigV2,
  from: string,
  days: number = WEEK_CHANGES_DAYS
): WeekChangeV2[] {
  const to = addDays(from, days - 1);
  const windowDates = Array.from({ length: Math.max(days, 0) }, (_, i) => addDays(from, i));
  const dayBefore = addDays(from, -1);
  const exceptions = config.dateExceptions.filter(isLive);
  const blocks = config.availabilityBlocks.filter(isLive);
  const liveSchedules = new Map(
    config.weeklySchedules.filter((s) => s.archivedAt == null).map((s) => [s.id, s] as const)
  );
  const out: WeekChangeV2[] = [];

  for (const exc of exceptions) {
    const dates = windowDates.filter((d) => exceptionCovers(exc, d));
    const startedBefore = exceptionCovers(exc, dayBefore);

    if (exc.kind === "closed") {
      if (dates.length > 0 && !startedBefore) {
        out.push({ kind: "closure", ruleId: exc.id, dates, source: "exception" });
      }
      if (exc.endsOn != null) {
        const reopen = firstReopenDate(config, exc.endsOn, to, from, exceptions, blocks);
        if (reopen != null) {
          out.push({ kind: "reopen", ruleId: exc.id, date: reopen, source: "exception" });
        }
      }
    } else if (exc.kind === "different_hours") {
      if (exc.services != null && dates.length > 0 && !startedBefore) {
        out.push({ kind: "specialHours", ruleId: exc.id, dates });
      }
    } else if (exc.kind === "use_schedule") {
      const schedule = liveSchedules.get(exc.scheduleId);
      if (!schedule) continue;
      if (dates.length > 0 && !startedBefore) {
        out.push(
          schedule.isDefault
            ? { kind: "regularHours", scheduleId: schedule.id, date: dates[0]! }
            : { kind: "seasonalStarts", scheduleId: schedule.id, date: dates[0]!, ruleId: exc.id }
        );
      }
      if (!schedule.isDefault && exc.endsOn != null) {
        const after = addDays(exc.endsOn, 1);
        if (after >= from && after <= to) {
          out.push({ kind: "seasonalEnds", scheduleId: schedule.id, date: after });
        }
      }
    }
  }

  for (const block of blocks) {
    const dates = windowDates.filter((d) => blockCoversDate(block, d));
    const isRepeating = block.repeatWeekdays.length > 0;
    const isNews =
      dates.length > 0 &&
      (isRepeating
        ? (() => {
            const first = firstActiveBlockDate(block, to);
            return first != null && first >= from && first <= to;
          })()
        : !blockCoversDate(block, dayBefore));
    if (isNews) {
      out.push({ kind: "closure", ruleId: block.id, dates, source: "block" });
    }
    if (shutsVenueBlock(block) && !isRepeating && block.endsOn != null) {
      const reopen = firstReopenDate(config, block.endsOn, to, from, exceptions, blocks);
      if (reopen != null) {
        out.push({ kind: "reopen", ruleId: block.id, date: reopen, source: "block" });
      }
    }
  }

  return out.sort(compareChanges);
}

/** The section ids a listed block closure names, so their names are fetched only when needed. */
export function sectionIdsOf(
  changes: readonly WeekChangeV2[],
  config: AvailabilityConfigV2
): string[] {
  const blocks = new Map(config.availabilityBlocks.map((b) => [b.id, b]));
  const ids = changes.flatMap((c) => {
    if (c.kind !== "closure" || c.source !== "block") return [];
    const block = blocks.get(c.ruleId);
    return block?.targetKind === "section" ? [block.sectionId] : [];
  });
  return [...new Set(ids)];
}

interface Names {
  readonly service: (id: string) => string;
  readonly schedule: (id: string) => string;
  readonly section: (id: string) => string;
}

function blockScopeOf(block: AvailabilityBlock, names: Names) {
  const window = block.window ? { from: clock(block.window.from), to: clock(block.window.to) } : {};
  switch (block.targetKind) {
    case "venue":
      return { scope: "whole_venue", ...window };
    case "service":
      return { scope: "service", service: names.service(block.venueServiceId), ...window };
    case "section":
      return { scope: "section", section: names.section(block.sectionId), ...window };
    case "channel":
      return { scope: "channel", channels: [...block.channels], ...window };
    case "table":
      return { scope: "table", ...window };
  }
}

function describe(
  change: WeekChangeV2,
  exceptions: Map<string, DateException>,
  blocks: Map<string, AvailabilityBlock>,
  names: Names
) {
  switch (change.kind) {
    case "closure": {
      if (change.source === "exception") {
        return { change: "closure", dates: change.dates, scope: "whole_venue" };
      }
      const block = blocks.get(change.ruleId);
      return {
        change: "closure",
        dates: change.dates,
        ...(block ? blockScopeOf(block, names) : {}),
      };
    }
    case "reopen":
      return { change: "reopen", date: change.date };
    case "specialHours": {
      const exc = exceptions.get(change.ruleId);
      const services =
        exc?.kind === "different_hours" && exc.services
          ? exc.services.services.map((s) => ({
              service: names.service(s.venueServiceId),
              opens: clock(s.opensAt),
              closes: clock(s.closesAt),
            }))
          : [];
      return { change: "special_hours", dates: change.dates, services };
    }
    case "seasonalStarts":
      return {
        change: "schedule_starts",
        date: change.date,
        schedule: names.schedule(change.scheduleId),
      };
    case "seasonalEnds":
      return {
        change: "schedule_ends",
        date: change.date,
        schedule: names.schedule(change.scheduleId),
      };
    case "regularHours":
      return {
        change: "regular_hours_resume",
        date: change.date,
        schedule: names.schedule(change.scheduleId),
      };
  }
}

/**
 * Each row described, keeping one reopening per date: a chain of back-to-back venue closures
 * yields a reopen row per closure, all on the same first open day.
 */
export function describeWeekChanges(
  changes: readonly WeekChangeV2[],
  config: AvailabilityConfigV2,
  sectionNames: ReadonlyMap<string, string>
) {
  const exceptions = new Map(config.dateExceptions.map((e) => [e.id, e]));
  const blocks = new Map(config.availabilityBlocks.map((b) => [b.id, b]));
  const byId = <T extends { id: string; name: string }>(rows: readonly T[]) => {
    const map = new Map(rows.map((r) => [r.id, r.name]));
    return (id: string) => map.get(id) ?? id;
  };
  const names: Names = {
    service: byId(config.venueServices),
    schedule: byId(config.weeklySchedules),
    section: (id) => sectionNames.get(id) ?? id,
  };
  const firstReopenOn = (date: string) =>
    changes.findIndex((c) => c.kind === "reopen" && c.date === date);
  return changes
    .filter((c, i) => c.kind !== "reopen" || firstReopenOn(c.date) === i)
    .map((c) => describe(c, exceptions, blocks, names));
}
