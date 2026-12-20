import { randomUUID } from "node:crypto";
import { addDays, expandSectionRules, resolveDay, type ConfigIssue } from "@mbe/availability";
import type {
  AvailabilityChangeDetail,
  AvailabilityConfig,
  AvailabilityConfigSource,
  AvailabilityDaySummary,
  PreviewAvailabilityParsed,
  PutAvailabilityConfigBody,
  StrandedReservation,
} from "@mbe/types";
import { inVenueTransaction } from "./in-venue-transaction.js";
import {
  affectedRange,
  diffConfig,
  inverseOf,
  settleDraft,
  type ConfigDiff,
  type ConfigInverse,
  type ReferenceIssue,
} from "./availability-config-plan.js";
import {
  findStrandedReservations,
  summarizeDay,
  type BookedReservation,
} from "./availability-config-checks.js";
import { createStepTrace, type StepTrace } from "./availability-config-timing.js";
import type { AvailabilityRefusal } from "./availability-refusal.js";
import { configSavedDetail } from "./availability-change-detail.js";
import { readStoredConfig, type ConfigRowConflict } from "./availability-config-rows.js";
import { civilDateIn, planVenueMigration } from "./availability-migration.js";
import { planPreview, type PreviewPlan } from "./availability-preview.js";
import type { ConfigState, LegacyNotes } from "./availability-config-state.js";
import { futureBookings, type StoreClient, type StoreDb } from "./availability-config-shared.js";
import { prisma } from "./database.js";
import { onActivePlanWhere } from "./bookable-tables.js";
import { loadDateRuleIds } from "./date-rule-ids.js";
import { loadSectionIndex, type SectionIndex } from "./section-index.js";
import { isV2ReadEnabled } from "./availability-snapshot-shared.js";
import { projectV2ToV1 } from "./availability-project-v2-to-v1.js";
import {
  hasV2WriteDelegates,
  listAvailabilityDaysV2,
  loadConfigStateV2,
} from "./availability-config-v2.js";

/**
 * The availability config store (docs/features/venue-availability/
 * architecture.md § Availability store). Reads and writes the config rows
 * inside the venue's RLS context; every committed save bumps
 * `Venue.availabilityVersion` by compare-and-set, writes an
 * `AvailabilityChange` with its inverse, and rewrites the legacy
 * `Venue.operatingHours` as `projectLegacyOperatingHours(config)` — all in
 * one transaction.
 *
 * A venue with no rows yet (the backfill has not reached it, or its hours
 * could not be read) is served its legacy-derived config, with
 * `source: "legacy"`, and its version as stored: the backfill does not bump
 * `availabilityVersion`, so such a venue reads version 0 and its first save
 * makes it 1. There is no separate "migrated" version; compare-and-set only
 * needs the number to move on every save. The derived config's ids are
 * deterministic per venue, so a client that read it can address its rows,
 * and the first save writes the whole derived config as rows.
 */

export type { ConfigState, LegacyNotes } from "./availability-config-state.js";
export {
  futureBookings,
  refuseSeriesChanged,
  stillToServeWhere,
  toDbDate,
  toSummary,
  type SavedChange,
  type SaveOutcome,
  type StoreClient,
  type StoreDb,
} from "./availability-config-shared.js";

const hasRegularSchedule = (config: AvailabilityConfig): boolean =>
  config.schedules.some((s) => s.isRegular && !s.archivedAt);

/** The legacy-derived week with every stored row kept, so a save drops nothing. */
function withStored(legacy: AvailabilityConfig, stored: AvailabilityConfig): AvailabilityConfig {
  return {
    schedules: [...legacy.schedules, ...stored.schedules],
    venueServices: [...legacy.venueServices, ...stored.venueServices],
    scheduleServices: [...legacy.scheduleServices, ...stored.scheduleServices],
    assignments: [...legacy.assignments, ...stored.assignments],
    dateRules: [...legacy.dateRules, ...stored.dateRules],
  };
}

/** Stable ids for a venue's legacy-derived config, the same on every read. */
function legacyIds(venueId: string): () => string {
  let n = 0;
  return () => `${venueId}-legacy-${++n}`;
}

function projectStateV2ToV1(
  stateV2: NonNullable<Awaited<ReturnType<typeof loadConfigStateV2>>>
): ConfigState {
  const expand = (cfg: typeof stateV2.stored) => {
    const v1 = projectV2ToV1(cfg);
    return {
      ...v1,
      dateRules: expandSectionRules(v1.dateRules, stateV2.sectionMembership),
    };
  };
  return {
    stored: expand(stateV2.stored),
    effective: expand(stateV2.effective),
    source: stateV2.source,
    ...(stateV2.legacyNotes ? { legacyNotes: stateV2.legacyNotes } : {}),
    ...(stateV2.legacyProblem ? { legacyProblem: stateV2.legacyProblem } : {}),
    version: stateV2.version,
    timezone: stateV2.timezone,
    operatingHours: stateV2.operatingHours,
  };
}

export async function loadConfigState(
  db: StoreDb,
  venueId: string,
  now: Date,
  trace?: StepTrace
): Promise<ConfigState | null> {
  if (isV2ReadEnabled() && hasV2WriteDelegates(db)) {
    const stateV2 = await loadConfigStateV2(db, venueId, now, trace);
    return stateV2 ? projectStateV2ToV1(stateV2) : null;
  }
  const timed = <T>(step: "venueLoad" | "storedConfigLoad", fn: () => Promise<T>): Promise<T> =>
    trace ? trace.time(step, fn) : fn();
  const [venue, stored] = await Promise.all([
    timed("venueLoad", () =>
      db.venue.findUnique({
        where: { id: venueId },
        select: {
          ianaTimezone: true,
          settings: true,
          operatingHours: true,
          availabilityVersion: true,
        },
      })
    ),
    timed("storedConfigLoad", () => readStoredConfig(db, venueId)),
  ]);
  if (!venue) return null;
  const base = {
    stored: stored.config,
    version: venue.availabilityVersion,
    timezone: venue.ianaTimezone,
    operatingHours: venue.operatingHours,
  };
  // The same choice, and the same lenient read, as the live listing's
  // snapshot loader, so the editor and the stranded check both start from
  // what guests see.
  if (hasRegularSchedule(stored.config)) {
    return { ...base, effective: stored.config, source: "rows" };
  }
  const plan = planVenueMigration(venue, now, legacyIds(venueId), { lenient: true });
  if (plan.kind === "migrate") {
    const { unreadableDays = [], coercions = [] } = plan.notes;
    const notes = unreadableDays.length + coercions.length > 0;
    return {
      ...base,
      effective: withStored(plan.config, stored.config),
      source: "legacy",
      ...(notes ? { legacyNotes: { unreadableDays, coercions } } : {}),
    };
  }
  if (plan.reason === "no_hours") return { ...base, effective: stored.config, source: "empty" };
  // Not even the lenient reader can read it, and the listing serves it as
  // closed too: the editor starts from that, and says why.
  return {
    ...base,
    effective: stored.config,
    source: "unreadable",
    legacyProblem: { reason: plan.reason, detail: plan.detail },
  };
}

function readState(client: StoreClient, venueId: string, now: Date): Promise<ConfigState | null> {
  return inVenueTransaction(client, venueId, async (tx) => {
    return loadConfigState(tx, venueId, now);
  });
}

/**
 * Rows the backfill wrote and nobody has saved over: the backfill writes no
 * audit row and every save writes one, so "rows, and no change yet" is the
 * state F11's "Your hours were carried over" banner is for. No new column.
 */
async function isCarriedOver(db: StoreDb, venueId: string): Promise<boolean> {
  const saved = await db.availabilityChange.findFirst({
    where: { venueId },
    select: { id: true },
  });
  return saved === null;
}

export async function getAvailabilityConfig(
  venueId: string,
  now: Date,
  client: StoreClient = prisma,
  trace: StepTrace = createStepTrace(venueId)
): Promise<{
  config: AvailabilityConfig;
  version: number;
  source: AvailabilityConfigSource;
  migrated?: true;
  legacyNotes?: LegacyNotes;
  legacyProblem?: { reason: string; detail: string };
} | null> {
  let read;
  try {
    read = await inVenueTransaction(client, venueId, async (tx) => {
      trace.lap("txStart");
      const loaded = await loadConfigState(tx, venueId, now, trace);
      const migrated =
        loaded?.source === "rows" &&
        (await trace.time("changeLookup", () => isCarriedOver(tx, venueId)));
      trace.touch();
      return { loaded, migrated };
    });
    trace.lap("commit");
  } finally {
    trace.flush();
  }
  const state = read.loaded;
  if (!state) return null;
  const { effective: config, version, source, legacyNotes, legacyProblem } = state;
  return {
    config,
    version,
    source,
    ...(read.migrated ? { migrated: true as const } : {}),
    ...(legacyNotes ? { legacyNotes } : {}),
    ...(legacyProblem ? { legacyProblem } : {}),
  };
}

/** Calendar summaries for `from`..`to` inclusive; the caller bounds the range. */
export async function listAvailabilityDays(
  venueId: string,
  from: string,
  to: string,
  now: Date,
  client: StoreClient = prisma
): Promise<AvailabilityDaySummary[] | null> {
  if (isV2ReadEnabled()) {
    const days = await inVenueTransaction(client, venueId, async (tx) => {
      if (hasV2WriteDelegates(tx)) return null;
      const state = await loadConfigState(tx, venueId, now);
      if (!state) return undefined;
      const snapshot = { timezone: state.timezone, config: state.effective };
      const out: AvailabilityDaySummary[] = [];
      for (let date = from; date <= to; date = addDays(date, 1)) {
        out.push(summarizeDay(state.effective, resolveDay(snapshot, date)));
      }
      return out;
    });
    if (days !== null) return days ?? null;
    return listAvailabilityDaysV2(venueId, from, to, now, client);
  }
  const state = await readState(client, venueId, now);
  if (!state) return null;
  const snapshot = { timezone: state.timezone, config: state.effective };
  const days: AvailabilityDaySummary[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    days.push(summarizeDay(state.effective, resolveDay(snapshot, date)));
  }
  return days;
}

// ── Save ────────────────────────────────────────────────────────────────────

export type SavePlan =
  | { kind: "invalid"; issues: (ConfigIssue | ReferenceIssue)[] }
  | { kind: "stranded"; reservations: StrandedReservation[] }
  | {
      kind: "write";
      next: AvailabilityConfig;
      diff: ConfigDiff;
      inverse: ConfigInverse;
      range: { from: string | null; to: string | null };
      summary: string;
      detail: AvailabilityChangeDetail;
    };

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function describeDiff(detail: AvailabilityChangeDetail): string {
  const rows = `${detail.added} added, ${detail.changed} changed, ${detail.removed} removed`;
  if (detail.code !== "regular_week_changed") return `Availability updated: ${rows}`;
  const days = (detail.weekdays ?? []).map((d) => WEEKDAY_NAMES[d]).join(", ");
  return `Regular week changed on ${days} from ${detail.startsOn}: ${rows}`;
}

/** The decision half of a save, pure: what the change becomes, or why it is refused. */
export function planSave(input: {
  state: ConfigState;
  body: Pick<PutAvailabilityConfigBody, "changes" | "scopeConflicts"> & {
    expectedVersion?: number;
  };
  bookings: readonly BookedReservation[];
  /** Every table of the venue, active or not: a date rule may only block these. */
  tableIds: ReadonlySet<string>;
  sections?: SectionIndex;
  /** Every rule row of the venue, removed ones too (a `seriesId` may name a removed series). */
  ruleIds?: ReadonlySet<string>;
  now: Date;
  newId?: () => string;
  /** Undoing a venue's first save returns it to no hours at all, which is not an error. */
  allowNoHours?: boolean;
  /** A revert: apply the rows exactly, without settling scope conflicts. */
  exact?: boolean;
}): SavePlan {
  const { state, body, bookings, now } = input;
  const { next, issues: allIssues } = settleDraft({
    snapshot: { timezone: state.timezone, config: state.effective },
    changes: body.changes,
    scopeConflicts: body.scopeConflicts,
    ...(input.exact ? { exact: true } : {}),
    tableIds: input.tableIds,
    ...(input.sections ? { sections: input.sections } : {}),
    ...(input.ruleIds ? { ruleIds: input.ruleIds } : {}),
    now,
    today: civilDateIn(now, state.timezone),
    newId: input.newId ?? randomUUID,
  });
  const noHours = next.schedules.every((s) => s.archivedAt);
  const issues =
    input.allowNoHours && noHours
      ? allIssues.filter((i) => !("code" in i && i.code === "no_regular_schedule"))
      : allIssues;
  if (issues.length > 0) return { kind: "invalid", issues };

  const reservations = findStrandedReservations(
    { timezone: state.timezone, config: state.effective },
    { timezone: state.timezone, config: next },
    bookings
  );
  if (reservations.length > 0) return { kind: "stranded", reservations };

  return writePlan(state, next, now);
}

/** The write half of a plan: the rows, the way back and the audit text for `next`. */
export function writePlan(
  state: ConfigState,
  next: AvailabilityConfig,
  now: Date
): Extract<SavePlan, { kind: "write" }> {
  const diff = diffConfig(state.stored, next);
  const detail = configSavedDetail(diff, state.stored, next, civilDateIn(now, state.timezone));
  return {
    kind: "write",
    next,
    diff,
    inverse: inverseOf(state.stored, diff, state.operatingHours),
    range: affectedRange(state.stored, diff, civilDateIn(now, state.timezone)),
    summary: describeDiff(detail),
    detail,
  };
}

/** A unique-constraint refusal as the 422 a client can act on, addressed into the next config. */
export function conflictIssue(
  error: ConfigRowConflict,
  next: AvailabilityConfig
): Extract<AvailabilityRefusal, { kind: "invalid" }> {
  const index = (next[error.table] as { id: string }[]).findIndex((r) => r.id === error.id);
  return {
    kind: "invalid",
    issues: [
      error.onId
        ? {
            path: `${error.table}[${index}].id`,
            code: "id_taken",
            message: "This id is already used; choose another.",
          }
        : {
            path: `${error.table}[${index}]`,
            code: "duplicate_row",
            message: "Another row already has these values.",
          },
    ],
  };
}

// ── Preview ─────────────────────────────────────────────────────────────────

/** The server gives up on a preview after this long (architecture § Reservations HTTP). */
const PREVIEW_TIMEOUT_MS = 5000;

export type PreviewOutcome = { kind: "not_found" } | { kind: "timeout" } | PreviewPlan;

/**
 * Read-only: loads the config and every future booking once, with no version
 * bump and no lock, then lets the pure planner compute the rest. Anything
 * that outlives the timeout is answered `timeout` (the caller returns 503).
 */
export async function previewAvailabilityConfig(
  input: {
    venueId: string;
    body: PreviewAvailabilityParsed;
    now: Date;
    timeoutMs?: number;
  },
  client: StoreClient = prisma
): Promise<PreviewOutcome> {
  const { venueId, body, now } = input;
  const run = inVenueTransaction(client, venueId, async (tx): Promise<PreviewOutcome> => {
    const state = await loadConfigState(tx, venueId, now);
    if (!state) return { kind: "not_found" };
    const [bookings, tables, sections, ruleIds] = await Promise.all([
      futureBookings(tx, venueId, civilDateIn(now, state.timezone), now),
      tx.table.findMany({
        where: { venueId, ...onActivePlanWhere() },
        select: {
          id: true,
          name: true,
          capacity: true,
          minCovers: true,
          maxCovers: true,
          isActive: true,
          priority: true,
        },
      }),
      loadSectionIndex(tx, venueId),
      loadDateRuleIds(tx, venueId),
    ]);
    return planPreview({
      state,
      body,
      bookings,
      tableIds: new Set(tables.map((t) => t.id)),
      sections,
      ruleIds,
      tables,
      now,
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<PreviewOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timeout" }), input.timeoutMs ?? PREVIEW_TIMEOUT_MS);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
    // A preview that lost the race still settles; its failure has no reader.
    run.catch(() => undefined);
  }
}
