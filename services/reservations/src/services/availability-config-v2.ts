import {
  addDays,
  diffDaysV2,
  expandSectionBlocks,
  foldV1ToV2,
  projectLegacyOperatingHoursV2,
  resolveDayV2,
  validateConfigV2,
  type BookingSnapshotV2,
  type ConfigIssueV2,
  type EngineTable,
} from "@mbe/availability";
import {
  PREVIEW_STRANDED_PAGE_SIZE,
  PREVIEW_WINDOW_DAYS,
  type AvailabilityChangeDetail,
  type AvailabilityConfigSource,
  type AvailabilityConfigV2,
  type AvailabilityDaySummary,
  type PreviewAvailabilityV2Parsed,
  type PreviewResult,
  type PutAvailabilityConfigV2Body,
  type StrandedReservation,
} from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import {
  affectedRangeV2,
  configSavedDetailV2,
  diffConfigV2,
  inverseOfV2,
  normalizeConfigV2WithBlocks,
  referenceIssuesV2,
  settleDraftV2,
  touchedIssuesV2,
  type ConfigDiffV2,
  type ConfigInverseV2,
} from "./availability-config-plan-v2.js";
import {
  ConfigRowConflictV2,
  writeConfigDiffV2,
  type ConfigRowV2WriteDb,
} from "./availability-config-rows-v2.js";
import {
  findStrandedReservationsV2,
  summarizeDayV2,
  type BookedReservation,
} from "./availability-config-checks.js";
import type { ReferenceIssue } from "./availability-config-plan.js";
import { createStepTrace, type StepTrace } from "./availability-config-timing.js";
import type { LegacyNotes } from "./availability-config-state.js";
import {
  detailData,
  futureBookings,
  refuseStale,
  toDbDate,
  type SavedChange,
  type SaveOutcome,
  type SavePrepared,
  type SaveVersion,
  type StoreClient,
  type StoreDb,
} from "./availability-config-shared.js";
import { civilDateIn, planVenueMigration } from "./availability-migration.js";
import { scopeIncludes } from "./availability-preview.js";
import {
  inAvailabilityTransaction,
  refuse,
  Refused,
  type AvailabilityRefusal,
} from "./availability-refusal.js";
import { readStoredConfigV2 } from "./availability-snapshot-v2.js";
import { onActivePlanWhere } from "./bookable-tables.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import type { ActedVia } from "./reservation-events.js";
import { loadSectionIndex, type SectionIndex } from "./section-index.js";

/**
 * V2 availability config store (ADR-041 Stage 4, #12838).
 *
 * Reads and writes the five V2 tables (`venue_services`, `weekly_schedules`,
 * `weekly_schedule_services`, `date_exceptions`, `availability_blocks` +
 * `availability_block_tables`) inside the venue's RLS context, writes
 * `AvailabilityChange` audit rows with `inverse.version = 2`, and projects
 * `Venue.operatingHours` via `projectLegacyOperatingHoursV2`.
 */

export type StoreDbV2 = StoreDb & ConfigRowV2WriteDb;

export function hasV2WriteDelegates(db: unknown): db is StoreDbV2 {
  if (typeof db !== "object" || db === null) return false;
  const d = db as Record<string, unknown>;
  return (
    d["weeklySchedule"] != null &&
    d["weeklyScheduleService"] != null &&
    d["dateException"] != null &&
    d["availabilityBlock"] != null &&
    d["availabilityBlockTable"] != null
  );
}

export interface ConfigStateV2 {
  stored: AvailabilityConfigV2;
  effective: AvailabilityConfigV2;
  sectionMembership: Map<string, string[]>;
  source: AvailabilityConfigSource;
  legacyNotes?: LegacyNotes;
  legacyProblem?: { reason: string; detail: string };
  version: number;
  timezone: string;
  operatingHours: unknown;
  venueMaxPartySize?: number | null;
}

function readVenueMaxPartySize(settings: unknown): number | null {
  if (typeof settings !== "object" || settings === null) return null;
  const raw = (settings as Record<string, unknown>).maxPartySize;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : null;
}

const hasDefaultWeeklySchedule = (config: AvailabilityConfigV2): boolean =>
  config.weeklySchedules.some((s) => s.isDefault && !s.archivedAt);

function legacyIdsV2(venueId: string): (prefix?: string) => string {
  let n = 0;
  return (prefix) => `${venueId}-legacy-${prefix ? `${prefix}-` : ""}${++n}`;
}

function mergeWithStoredV2(
  legacy: AvailabilityConfigV2,
  stored: AvailabilityConfigV2
): AvailabilityConfigV2 {
  return {
    venueServices: [...legacy.venueServices, ...stored.venueServices],
    weeklySchedules: [...legacy.weeklySchedules, ...stored.weeklySchedules],
    weeklyScheduleServices: [...legacy.weeklyScheduleServices, ...stored.weeklyScheduleServices],
    dateExceptions: [...legacy.dateExceptions, ...stored.dateExceptions],
    availabilityBlocks: [...legacy.availabilityBlocks, ...stored.availabilityBlocks],
    availabilityBlockTables: [...legacy.availabilityBlockTables, ...stored.availabilityBlockTables],
  };
}

function toPlainConfigV2(
  expanded: Awaited<ReturnType<typeof readStoredConfigV2>>["config"]
): AvailabilityConfigV2 {
  return {
    venueServices: expanded.venueServices,
    weeklySchedules: expanded.weeklySchedules,
    weeklyScheduleServices: expanded.weeklyScheduleServices,
    dateExceptions: expanded.dateExceptions,
    availabilityBlocks: expanded.availabilityBlocks.map((b) => {
      if (b.targetKind === "section") {
        // Strip derived expanded tableIds on section blocks in the stored representation.
        const { tableIds: _derived, ...rest } = b;
        return rest;
      }
      return b;
    }),
    availabilityBlockTables: expanded.availabilityBlockTables,
  };
}

export async function loadConfigStateV2(
  db: StoreDbV2,
  venueId: string,
  now: Date,
  trace?: StepTrace
): Promise<ConfigStateV2 | null> {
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
    timed("storedConfigLoad", () => readStoredConfigV2(db, venueId)),
  ]);
  if (!venue) return null;
  const storedConfig = toPlainConfigV2(stored.config);
  const base = {
    stored: storedConfig,
    sectionMembership: stored.sectionMembership,
    version: venue.availabilityVersion,
    timezone: venue.ianaTimezone,
    operatingHours: venue.operatingHours,
    venueMaxPartySize: readVenueMaxPartySize(venue.settings),
  };
  if (hasDefaultWeeklySchedule(storedConfig)) {
    return { ...base, effective: storedConfig, source: "rows" };
  }
  const genId = legacyIdsV2(venueId);
  const plan = planVenueMigration(venue, now, () => genId(), { lenient: true });
  if (plan.kind === "migrate") {
    const today = civilDateIn(now, venue.ianaTimezone);
    const folded = foldV1ToV2(plan.config, {
      today,
      horizonEnd: addDays(today, 366),
      newId: (prefix) => genId(prefix),
      nowIso: now.toISOString(),
    }).config;
    const { unreadableDays = [], coercions = [] } = plan.notes;
    const notes = unreadableDays.length + coercions.length > 0;
    return {
      ...base,
      effective: mergeWithStoredV2(folded, storedConfig),
      source: "legacy",
      ...(notes ? { legacyNotes: { unreadableDays, coercions } } : {}),
    };
  }
  if (plan.reason === "no_hours") return { ...base, effective: storedConfig, source: "empty" };
  return {
    ...base,
    effective: storedConfig,
    source: "unreadable",
    legacyProblem: { reason: plan.reason, detail: plan.detail },
  };
}

async function isCarriedOverV2(db: StoreDbV2, venueId: string): Promise<boolean> {
  const saved = await db.availabilityChange.findFirst({
    where: { venueId },
    select: { id: true },
  });
  return saved === null;
}

export async function getAvailabilityConfigV2(
  venueId: string,
  now: Date,
  client: StoreClient = prisma,
  trace: StepTrace = createStepTrace(venueId)
): Promise<{
  config: AvailabilityConfigV2;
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
      const db = tx as unknown as StoreDbV2;
      const loaded = await loadConfigStateV2(db, venueId, now, trace);
      const migrated =
        loaded?.source === "rows" &&
        (await trace.time("changeLookup", () => isCarriedOverV2(db, venueId)));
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

export async function listAvailabilityDaysV2(
  venueId: string,
  from: string,
  to: string,
  now: Date,
  client: StoreClient = prisma
): Promise<AvailabilityDaySummary[] | null> {
  const state = await inVenueTransaction(client, venueId, async (tx) =>
    loadConfigStateV2(tx as unknown as StoreDbV2, venueId, now)
  );
  if (!state) return null;
  const snapshot = {
    timezone: state.timezone,
    config: {
      ...state.effective,
      availabilityBlocks: expandSectionBlocks(
        state.effective.availabilityBlocks,
        state.sectionMembership
      ),
    },
    sectionMembership: state.sectionMembership,
  };
  const days: AvailabilityDaySummary[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    days.push(summarizeDayV2(state.effective, resolveDayV2(snapshot, date)));
  }
  return days;
}

// ── Save planning & commit ──────────────────────────────────────────────────

export type SavePlanV2 =
  | { kind: "invalid"; issues: (ConfigIssueV2 | ReferenceIssue)[] }
  | { kind: "stranded"; reservations: StrandedReservation[] }
  | {
      kind: "write";
      next: AvailabilityConfigV2;
      diff: ConfigDiffV2;
      inverse: ConfigInverseV2;
      range: { from: string | null; to: string | null };
      summary: string;
      detail: AvailabilityChangeDetail;
    };

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function describeDiffV2(detail: AvailabilityChangeDetail): string {
  const rows = `${detail.added} added, ${detail.changed} changed, ${detail.removed} removed`;
  if (detail.code !== "regular_week_changed") return `Availability updated: ${rows}`;
  const days = (detail.weekdays ?? []).map((d) => WEEKDAY_NAMES[d]).join(", ");
  return `Regular week changed on ${days} from ${detail.startsOn}: ${rows}`;
}

function writePlanV2(
  state: ConfigStateV2,
  next: AvailabilityConfigV2,
  now: Date
): Extract<SavePlanV2, { kind: "write" }> {
  const diff = diffConfigV2(state.stored, next);
  const detail = configSavedDetailV2(diff, state.stored, next, civilDateIn(now, state.timezone));
  return {
    kind: "write",
    next,
    diff,
    inverse: inverseOfV2(state.stored, diff, state.operatingHours),
    range: affectedRangeV2(state.stored, diff, civilDateIn(now, state.timezone)),
    summary: describeDiffV2(detail),
    detail,
  };
}

function planSaveV2(input: {
  state: ConfigStateV2;
  body: Pick<PutAvailabilityConfigV2Body, "changes">;
  bookings: readonly BookedReservation[];
  tableIds: ReadonlySet<string>;
  sections?: SectionIndex;
  now: Date;
  allowNoHours?: boolean;
}): SavePlanV2 {
  const { state, body, bookings, now } = input;
  const {
    next,
    expanded,
    issues: allIssues,
  } = settleDraftV2({
    config: state.effective,
    changes: body.changes,
    tableIds: input.tableIds,
    ...(input.sections ? { sections: input.sections } : {}),
    venueMaxPartySize: state.venueMaxPartySize ?? null,
    now,
  });
  const noHours = next.weeklySchedules.every((s) => s.archivedAt);
  const issues =
    input.allowNoHours && noHours
      ? allIssues.filter((i) => !("code" in i && i.code === "no_default_schedule"))
      : allIssues;
  if (issues.length > 0) return { kind: "invalid", issues };

  const beforeExpanded = {
    ...state.effective,
    availabilityBlocks: expandSectionBlocks(
      state.effective.availabilityBlocks,
      input.sections?.membership ?? state.sectionMembership
    ),
  };
  const reservations = findStrandedReservationsV2(
    {
      timezone: state.timezone,
      config: beforeExpanded,
      sectionMembership: input.sections?.membership ?? state.sectionMembership,
    },
    {
      timezone: state.timezone,
      config: expanded,
      sectionMembership: input.sections?.membership ?? state.sectionMembership,
    },
    bookings
  );
  if (reservations.length > 0) return { kind: "stranded", reservations };

  return writePlanV2(state, next, now);
}

function conflictIssueV2(
  error: ConfigRowConflictV2,
  next: AvailabilityConfigV2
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
            message: "Another row already holds these values.",
          },
    ],
  };
}

type SaveSourceV2 =
  | {
      changes: PutAvailabilityConfigV2Body["changes"];
      next?: undefined;
      validate?: undefined;
    }
  | {
      next: AvailabilityConfigV2;
      validate?: "full" | "touched";
      changes?: undefined;
    };

export type SaveRequestV2 = SaveSourceV2 & {
  kind: string;
  summary?: string;
  detail?: AvailabilityChangeDetail | null;
  stranded?: "refuse" | "caller";
  prepare?: (
    tx: StoreDbV2,
    plan: Extract<SavePlanV2, { kind: "write" }>
  ) => Promise<SavePrepared> | SavePrepared;
  operatingHours?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  allowNoHours?: boolean;
  reviveExceptions?: ReadonlySet<string>;
  reviveBlocks?: ReadonlySet<string>;
  afterChange?: (tx: StoreDbV2, changeId: string) => Promise<void>;
};

async function bumpVersionV2(tx: StoreDbV2, venueId: string, version: SaveVersion) {
  if ("current" in version) {
    const bumped = await tx.venue.update({
      where: { id: venueId },
      data: { availabilityVersion: { increment: 1 } },
      select: { availabilityVersion: true },
    });
    return bumped.availabilityVersion;
  }
  const cas = await tx.venue.updateMany({
    where: { id: venueId, availabilityVersion: version.expected },
    data: { availabilityVersion: { increment: 1 } },
  });
  if (cas.count === 0) return refuse(await refuseStale(tx, venueId, version.expected));
  return version.expected + 1;
}

async function planRequestV2(
  tx: StoreDbV2,
  state: ConfigStateV2,
  request: SaveRequestV2,
  input: { venueId: string; now: Date }
): Promise<SavePlanV2> {
  const { venueId, now } = input;
  const [tables, sections] = await Promise.all([
    tx.table.findMany({ where: { venueId }, select: { id: true } }),
    loadSectionIndex(tx, venueId),
  ]);
  const tableIds = new Set(tables.map((t) => t.id));
  const bookings =
    request.stranded === "caller"
      ? []
      : await futureBookings(tx, venueId, civilDateIn(now, state.timezone), now);
  if (!request.next) {
    return planSaveV2({
      state,
      body: { changes: request.changes },
      bookings,
      tableIds,
      sections,
      now,
      ...(request.allowNoHours ? { allowNoHours: true } : {}),
    });
  }
  const plan = writePlanV2(state, request.next, now);
  const allFound: (ConfigIssueV2 | ReferenceIssue)[] = [
    ...validateConfigV2(request.next, { venueMaxPartySize: state.venueMaxPartySize ?? null }),
    ...referenceIssuesV2(request.next, tableIds, sections.ids),
  ];
  const noHours = request.next.weeklySchedules.every((s) => s.archivedAt);
  const filtered =
    request.allowNoHours && noHours
      ? allFound.filter((i) => !("code" in i && i.code === "no_default_schedule"))
      : allFound;
  const issues =
    request.validate === "touched" ? touchedIssuesV2(filtered, request.next, plan.diff) : filtered;
  if (issues.length > 0) return { kind: "invalid", issues };

  const reservations = findStrandedReservationsV2(
    {
      timezone: state.timezone,
      config: normalizeConfigV2WithBlocks(state.effective, sections),
      sectionMembership: sections.membership,
    },
    {
      timezone: state.timezone,
      config: normalizeConfigV2WithBlocks(request.next, sections),
      sectionMembership: sections.membership,
    },
    bookings
  );
  return reservations.length > 0 ? { kind: "stranded", reservations } : plan;
}

/**
 * The single V2 save path: takes the venue row lock via `availabilityVersion`,
 * loads V2 state, validates via `validateConfigV2`, checks stranding, writes
 * V2 rows, writes an `AvailabilityChange` with `inverse.version = 2`, and
 * updates `Venue.operatingHours` via `projectLegacyOperatingHoursV2`.
 */
export async function commitSaveV2(
  tx: StoreDbV2,
  input: {
    venueId: string;
    actorId: string;
    actorName?: string | null;
    actedVia?: ActedVia | null;
    version: SaveVersion;
    now: Date;
  },
  resolve: (state: ConfigStateV2, committed: { committedVersion: number }) => Promise<SaveRequestV2>
): Promise<SavedChange> {
  const { venueId, actorId, actorName = null, actedVia = null, now } = input;
  const version = await bumpVersionV2(tx, venueId, input.version);

  const state = await loadConfigStateV2(tx, venueId, now);
  if (!state) return refuse({ kind: "not_found" });
  const request = await resolve(state, { committedVersion: version });
  const plan = await planRequestV2(tx, state, request, { venueId, now });
  if (plan.kind !== "write") return refuse(plan);

  await writeConfigDiffV2(tx, venueId, plan.diff, {
    actorId,
    now,
    ...(request.reviveExceptions ? { reviveExceptions: request.reviveExceptions } : {}),
    ...(request.reviveBlocks ? { reviveBlocks: request.reviveBlocks } : {}),
  }).catch((error: unknown) => {
    throw error instanceof ConfigRowConflictV2
      ? new Refused(conflictIssueV2(error, plan.next))
      : error;
  });

  const prepared = (await request.prepare?.(tx, plan)) ?? {};
  const range = prepared.range ?? plan.range;
  const detail = prepared.detail !== undefined ? prepared.detail : request.detail;
  const change = await tx.availabilityChange.create({
    data: {
      venueId,
      actorId,
      actorName,
      ...(actedVia ? { actedVia } : {}),
      at: now,
      kind: request.kind,
      summary: prepared.summary ?? request.summary ?? plan.summary,
      ...detailData(detail === undefined ? plan.detail : detail),
      affectedFrom: toDbDate(range.from),
      affectedTo: toDbDate(range.to),
      inverse: { ...plan.inverse, ...prepared.inverseMeta } as unknown as Prisma.InputJsonValue,
      ...(prepared.notifiedGuests === undefined ? {} : { notifiedGuests: prepared.notifiedGuests }),
      version,
    },
    select: { id: true },
  });
  await request.afterChange?.(tx, change.id);
  await tx.venue.update({
    where: { id: venueId },
    data: {
      operatingHours:
        request.operatingHours ??
        (projectLegacyOperatingHoursV2(plan.next) as unknown as Prisma.InputJsonValue),
    },
  });
  return { kind: "saved", version, changeId: change.id };
}

export async function saveAvailabilityConfigV2(
  input: {
    venueId: string;
    actorId: string;
    actorName?: string | null;
    actedVia?: ActedVia | null;
    body: PutAvailabilityConfigV2Body;
    now: Date;
  },
  client: StoreClient = prisma
): Promise<SaveOutcome> {
  const { venueId, actorId, actorName, actedVia, body, now } = input;
  return inAvailabilityTransaction<SavedChange, SaveOutcome>(client, venueId, (tx) =>
    commitSaveV2(
      tx,
      { venueId, actorId, actorName, actedVia, version: { expected: body.expectedVersion }, now },
      async () => ({
        changes: body.changes,
        kind: "config",
      })
    )
  );
}

// ── Preview V2 ──────────────────────────────────────────────────────────────

const toServiceDate = (d: Date): string => d.toISOString().slice(0, 10);

const structuralV2 = (
  timezone: string,
  config: AvailabilityConfigV2,
  sectionMembership: ReadonlyMap<string, readonly string[]>,
  tables: readonly EngineTable[] = []
): BookingSnapshotV2 => ({
  timezone,
  config: {
    ...config,
    availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, sectionMembership),
  },
  sectionMembership,
  tables: [...tables],
  reservations: [],
  holds: [],
  settings: null,
});

type PreviewPlanV2 =
  | { kind: "invalid"; issues: (ConfigIssueV2 | ReferenceIssue)[] }
  | { kind: "ok"; result: PreviewResult };

function planPreviewV2(input: {
  state: ConfigStateV2;
  body: PreviewAvailabilityV2Parsed;
  bookings: readonly BookedReservation[];
  tableIds: ReadonlySet<string>;
  sections?: SectionIndex;
  tables?: readonly EngineTable[];
  now: Date;
}): PreviewPlanV2 {
  const { state, body, now } = input;
  const { draft, scope, focusDate, strandedOffset, compareWith, partySize } = body;
  const membership = input.sections?.membership ?? state.sectionMembership;
  const { next, issues } = settleDraftV2({
    config: state.effective,
    changes: draft.changes,
    tableIds: input.tableIds,
    ...(input.sections ? { sections: input.sections } : {}),
    venueMaxPartySize: state.venueMaxPartySize ?? null,
    now,
  });
  if (issues.length > 0) return { kind: "invalid", issues };

  const tables = (input.tables ?? []).filter((t) => t.isActive);
  const before = structuralV2(state.timezone, state.effective, membership, tables);
  const after = structuralV2(state.timezone, next, membership, tables);
  const base =
    compareWith === "regularWeek"
      ? structuralV2(
          state.timezone,
          {
            ...state.effective,
            dateExceptions: [],
            availabilityBlocks: [],
            availabilityBlockTables: [],
          },
          membership,
          tables
        )
      : before;

  const dates = Array.from({ length: PREVIEW_WINDOW_DAYS }, (_, i) => addDays(focusDate, i));
  const days = diffDaysV2(base, after, dates, {
    partySize,
    channel: "online",
    now,
    bookableOnly: tables.length > 0,
  });

  const focus = resolveDayV2(after, focusDate);
  const stranded = findStrandedReservationsV2(
    before,
    after,
    input.bookings.filter((b) => b.date && scopeIncludes(scope, toServiceDate(b.date)))
  ).sort((a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id));

  return {
    kind: "ok",
    result: {
      version: state.version,
      days,
      focusDay: summarizeDayV2(next, focus),
      stranded: {
        total: stranded.length,
        offset: strandedOffset,
        items: stranded.slice(strandedOffset, strandedOffset + PREVIEW_STRANDED_PAGE_SIZE),
      },
    },
  };
}

export type PreviewOutcomeV2 =
  | { kind: "ok"; result: PreviewResult }
  | { kind: "not_found" }
  | { kind: "timeout" }
  | { kind: "invalid"; issues: (ConfigIssueV2 | ReferenceIssue)[] };

const PREVIEW_TIMEOUT_MS = 5_000;

export async function previewAvailabilityConfigV2(
  input: { venueId: string; body: PreviewAvailabilityV2Parsed; now: Date },
  client: StoreClient = prisma
): Promise<PreviewOutcomeV2> {
  const { venueId, body, now } = input;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<PreviewOutcomeV2>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timeout" }), PREVIEW_TIMEOUT_MS);
  });
  const work = inVenueTransaction(client, venueId, async (tx): Promise<PreviewOutcomeV2> => {
    const db = tx as unknown as StoreDbV2;
    const state = await loadConfigStateV2(db, venueId, now);
    if (!state) return { kind: "not_found" };
    const [tables, sections, bookings] = await Promise.all([
      db.table.findMany({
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
      loadSectionIndex(db, venueId),
      futureBookings(db, venueId, civilDateIn(now, state.timezone), now),
    ]);
    const tableIds = new Set(tables.map((t) => t.id));
    return planPreviewV2({ state, body, bookings, tableIds, sections, tables, now });
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
    work.catch(() => undefined);
  }
}
