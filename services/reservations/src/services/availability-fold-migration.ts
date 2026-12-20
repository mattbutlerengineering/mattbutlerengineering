import { randomUUID } from "node:crypto";
import {
  SCOPE_HORIZON_DAYS,
  addDays,
  assertResolvedDayEquality,
  compareResolvedDays,
  encodeWeek,
  foldV1ToV2,
  intervalStrictlyContains,
  type AssertResolvedDayEqualityOptions,
  type AvailabilitySnapshot,
  type AvailabilitySnapshotV2,
  type BookingSnapshot,
  type EqualityMismatch,
  type FoldReconciliation,
  type FoldV1ToV2Result,
  type FoldedRuleMapping,
  type ServiceDate,
  type ServiceHours,
  type SoftDeletedV1DateRule,
  type V1DateRuleMetadata,
} from "@mbe/availability";
import { DateRuleSchema } from "@mbe/types";
import type {
  AvailabilityBlock,
  AvailabilityBlockSource,
  AvailabilityConfig,
  AvailabilityConfigV2,
  DateException,
  DateExceptionSource,
  DateRule,
  Schedule,
  ScheduleAssignment,
  ScheduleService,
  WeeklyScheduleService,
} from "@mbe/types";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { civilDateIn, planVenueMigration } from "./availability-migration.js";
import {
  parseConfigRows,
  SECTION_RULE_INCLUDE,
  type DateRuleRow,
  type SnapshotWarning,
} from "./availability-snapshot.js";
import {
  loadAvailabilitySnapshotV2,
  readStoredConfigV2,
  type SnapshotDbV2,
} from "./availability-snapshot-v2.js";
import { loadSectionIndex } from "./section-index.js";

/**
 * ADR-041 Stage 3 (#12837): live V1 -> V2 config fold migration, dual-write
 * synchronization, shadow-read flag helper, and emergency V2 -> V1 rollback.
 */

export const FOLD_MIGRATION_ACTOR = "system:availability-fold-migration";
const MAX_HORIZON_EXTRA_DAYS = 730;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const WHOLE_DAY_END = 2880;

/** Feature flag: mirror V1 mutations to V2 in the same transaction (default off). */
export function isV2DualWriteEnabled(): boolean {
  return process.env.AVAILABILITY_CONFIG_V2_DUAL_WRITE === "true";
}

/** Feature flag: compare V1 vs V2 snapshots in `loadAvailabilitySnapshot` (default off). */
export function isV2ShadowReadEnabled(): boolean {
  return process.env.AVAILABILITY_CONFIG_V2_SHADOW === "true";
}

export type V2RowDb = Pick<
  PrismaClient,
  | "weeklySchedule"
  | "weeklyScheduleService"
  | "dateException"
  | "availabilityBlock"
  | "availabilityBlockTable"
>;

export type FoldMigrationSource = "rows" | "legacy" | "empty" | "unreadable";

export interface FoldRowCounts {
  venueServices: number;
  weeklySchedules: number;
  weeklyScheduleServices: number;
  dateExceptions: number;
  availabilityBlocks: number;
  availabilityBlockTables: number;
  closureOutcomesBackfilled: number;
}

export type FoldVenueOutcome =
  | {
      venueId: string;
      outcome: "would_migrate" | "migrated";
      source: "rows" | "legacy";
      counts: FoldRowCounts;
      reconciliations: FoldReconciliation[];
    }
  | { venueId: string; outcome: "already_migrated" }
  | { venueId: string; outcome: "empty"; source: "empty" }
  | {
      venueId: string;
      outcome: "unreadable";
      source: "unreadable";
      reason: string;
      detail: string;
    }
  | {
      venueId: string;
      outcome: "mismatch";
      source: "rows" | "legacy";
      counts: FoldRowCounts;
      reconciliations: FoldReconciliation[];
      mismatches: EqualityMismatch[];
    }
  | { venueId: string; outcome: "not_found" };

export class FoldEqualityMismatchError extends Error {
  constructor(
    readonly venueId: string,
    readonly source: "rows" | "legacy",
    readonly counts: FoldRowCounts,
    readonly reconciliations: FoldReconciliation[],
    readonly mismatches: EqualityMismatch[],
    message: string
  ) {
    super(message);
    this.name = "FoldEqualityMismatchError";
  }
}

export interface FoldVenueOptions {
  apply: boolean;
  force?: boolean;
  now?: Date;
  pipelineSampleMode?: AssertResolvedDayEqualityOptions["pipelineSampleMode"];
  /** Test seam executed inside the transaction after writing V2 rows and before equality verification. */
  onBeforeVerify?: (tx: Prisma.TransactionClient) => Promise<void>;
}

const toServiceDate = (d: Date): ServiceDate => d.toISOString().slice(0, 10);
const toDbDate = (d: ServiceDate): Date => new Date(`${d}T00:00:00.000Z`);
const toDbDateOrNull = (d: ServiceDate | null | undefined): Date | null => (d ? toDbDate(d) : null);
const toInstantOrNull = (iso: string | null | undefined): Date | null =>
  iso ? new Date(iso) : null;
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;
const jsonOrNull = (value: unknown) => (value == null ? Prisma.DbNull : json(value));

const hasRegularSchedule = (config: AvailabilityConfig): boolean =>
  config.schedules.some((s) => s.isRegular && !s.archivedAt);

function legacyIds(venueId: string): () => string {
  let n = 0;
  return () => `${venueId}-legacy-${++n}`;
}

function withStored(legacy: AvailabilityConfig, stored: AvailabilityConfig): AvailabilityConfig {
  return {
    schedules: [...legacy.schedules, ...stored.schedules],
    venueServices: [...legacy.venueServices, ...stored.venueServices],
    scheduleServices: [...legacy.scheduleServices, ...stored.scheduleServices],
    assignments: [...legacy.assignments, ...stored.assignments],
    dateRules: [...legacy.dateRules, ...stored.dateRules],
  };
}

function computeHorizonEnd(v1: AvailabilityConfig, today: ServiceDate): ServiceDate {
  const minEnd = addDays(today, SCOPE_HORIZON_DAYS);
  const maxCap = addDays(today, MAX_HORIZON_EXTRA_DAYS);
  let maxEnd = minEnd;
  for (const a of v1.assignments) {
    if (a.endsOn && a.endsOn > maxEnd) maxEnd = a.endsOn;
    if (a.startsOn && a.startsOn > maxEnd) maxEnd = a.startsOn;
  }
  for (const r of v1.dateRules) {
    if (r.endsOn && r.endsOn > maxEnd) maxEnd = r.endsOn;
    if (r.startsOn > maxEnd) maxEnd = r.startsOn;
  }
  return maxEnd > maxCap ? maxCap : maxEnd;
}

type RawDateRuleWithMeta = DateRuleRow & {
  holidayKey?: string | null;
  bookingOpensAt?: Date | null;
  createdBy?: string;
  createdAt?: Date;
  deletedAt?: Date | null;
};

function toRuleSource(
  raw: string | undefined
): DateExceptionSource | AvailabilityBlockSource | undefined {
  if (raw === "manual" || raw === "holiday" || raw === "tonight" || raw === "pause") return raw;
  return undefined;
}

function parseSoftDeletedDateRule(row: RawDateRuleWithMeta): SoftDeletedV1DateRule | null {
  if (!row.deletedAt) return null;
  const bookingTypes =
    row.targetKind === "booking" && row.bookingTypes.length === 0
      ? ["online", "phone", "waitlist"]
      : row.bookingTypes;
  const candidate = {
    id: row.id,
    kind: row.kind,
    targetKind: row.targetKind,
    venueServiceId: row.venueServiceId,
    bookingTypes,
    sectionId: row.sectionId,
    tableIds: row.tables.map((t) => t.tableId),
    startsOn: toServiceDate(row.startsOn),
    endsOn: row.endsOn ? toServiceDate(row.endsOn) : null,
    repeat: row.repeat,
    window: row.window,
    payload: row.payload,
    useScheduleId: row.useScheduleId,
    seriesId: row.seriesId,
    guestMessage: row.guestMessage,
    staffNote: row.staffNote,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    ...(row.source === "pause" ? { origin: "pause" } : {}),
  };
  const parsed = DateRuleSchema.safeParse(candidate);
  const base: DateRule = parsed.success
    ? parsed.data
    : {
        kind: "closure",
        id: row.id,
        targetKind: "venue",
        startsOn: toServiceDate(row.startsOn),
        endsOn: row.endsOn ? toServiceDate(row.endsOn) : null,
        guestMessage: row.guestMessage,
      };
  return {
    ...base,
    deletedAt: row.deletedAt.toISOString(),
    source: toRuleSource(row.source),
    holidayKey: row.holidayKey ?? null,
    bookingOpensAt: row.bookingOpensAt ? row.bookingOpensAt.toISOString() : null,
  };
}

interface ClosureOutcomeForBackfill {
  id: string;
  dateRuleId: string;
  reservation: { date: Date };
}

interface BackfillUpdate {
  outcomeId: string;
  target: "date_exception" | "availability_block";
  targetId: string;
}

function resolveOutcomeBackfill(
  outcomes: readonly ClosureOutcomeForBackfill[],
  ruleIdMap: ReadonlyMap<string, FoldedRuleMapping>,
  reconciliations: readonly FoldReconciliation[],
  exceptionIds: ReadonlySet<string>,
  blockIds: ReadonlySet<string>
): BackfillUpdate[] {
  const updates: BackfillUpdate[] = [];
  for (const outcome of outcomes) {
    const mapping = ruleIdMap.get(outcome.dateRuleId);
    if (mapping && mapping.ids.length > 0) {
      let targetId = mapping.ids[0]!;
      if (mapping.fragments && mapping.fragments.length > 1) {
        const bookingDate = toServiceDate(outcome.reservation.date);
        const match = mapping.fragments.find(
          (f) => f.startsOn <= bookingDate && (f.endsOn === null || bookingDate <= f.endsOn)
        );
        if (match) targetId = match.id;
      }
      updates.push({ outcomeId: outcome.id, target: mapping.target, targetId });
      continue;
    }

    // Fallback: if a rule was merged or subsumed during reconciliation, point to its surviving target.
    const rec = reconciliations.find((r) => r.sourceRuleIds.includes(outcome.dateRuleId));
    const fallbackId = rec?.targetIds[0];
    if (fallbackId) {
      if (exceptionIds.has(fallbackId)) {
        updates.push({
          outcomeId: outcome.id,
          target: "date_exception",
          targetId: fallbackId,
        });
      } else if (blockIds.has(fallbackId)) {
        updates.push({
          outcomeId: outcome.id,
          target: "availability_block",
          targetId: fallbackId,
        });
      }
    }
  }
  return updates;
}

type SyncTxDb = Pick<
  PrismaClient,
  | "venue"
  | "schedule"
  | "venueService"
  | "scheduleService"
  | "scheduleAssignment"
  | "dateRule"
  | "closureOutcome"
  | "floorPlanSection"
> &
  V2RowDb;

async function clearV2RowsForVenue(
  tx: Pick<SyncTxDb, "closureOutcome"> & V2RowDb,
  venueId: string
) {
  // Null out ClosureOutcome V2 FKs before deleting V2 rows (`onDelete: Restrict`).
  await tx.closureOutcome.updateMany({
    where: { venueId },
    data: { dateExceptionId: null, availabilityBlockId: null },
  });
  await tx.availabilityBlockTable.deleteMany({ where: { venueId } });
  await tx.availabilityBlock.deleteMany({ where: { venueId } });
  await tx.dateException.deleteMany({ where: { venueId } });
  await tx.weeklyScheduleService.deleteMany({ where: { venueId } });
  await tx.weeklySchedule.deleteMany({ where: { venueId } });
}

async function writeFoldedV2Rows(
  tx: Pick<SyncTxDb, "venueService" | "closureOutcome"> & V2RowDb,
  venueId: string,
  folded: FoldV1ToV2Result,
  outcomes: readonly ClosureOutcomeForBackfill[],
  ruleCreatedBy: ReadonlyMap<string, string>,
  now: Date,
  actorId: string
): Promise<FoldRowCounts> {
  const { config } = folded;

  // Ensure all VenueService rows exist (for source === "legacy" venues).
  const existingVs = await tx.venueService.findMany({
    where: { venueId },
    select: { id: true },
  });
  const existingVsIds = new Set(existingVs.map((s) => s.id));
  const missingVs = config.venueServices.filter((s) => !existingVsIds.has(s.id));
  if (missingVs.length > 0) {
    await tx.venueService.createMany({
      data: missingVs.map((s) => ({
        id: s.id,
        venueId,
        name: s.name,
        position: s.position,
        archivedAt: toInstantOrNull(s.archivedAt),
      })),
    });
  }

  if (config.weeklySchedules.length > 0) {
    await tx.weeklySchedule.createMany({
      data: config.weeklySchedules.map((ws) => ({
        id: ws.id,
        venueId,
        name: ws.name,
        isDefault: ws.isDefault,
        archivedAt: toInstantOrNull(ws.archivedAt),
      })),
    });
  }

  if (config.weeklyScheduleServices.length > 0) {
    await tx.weeklyScheduleService.createMany({
      data: config.weeklyScheduleServices.map((wss) => ({
        id: wss.id,
        venueId,
        weeklyScheduleId: wss.weeklyScheduleId,
        venueServiceId: wss.venueServiceId,
        weekday: wss.weekday,
        opensAt: wss.opensAt,
        lastSeatingAt: wss.lastSeatingAt,
        closesAt: wss.closesAt,
        seating: json(wss.seating),
        bookingTypes: [...wss.bookingTypes],
        rules: json(wss.rules ?? {}),
      })),
    });
  }

  // Assign deterministic monotonic `createdAt` so `ORDER BY created_at ASC` preserves
  // exact fold emission order (crucial for guestMessage precedence on overlapping blocks).
  const baseMs = now.getTime();

  if (config.dateExceptions.length > 0) {
    await tx.dateException.createMany({
      data: config.dateExceptions.map((exc, idx) => ({
        id: exc.id,
        venueId,
        kind: exc.kind,
        startsOn: toDbDate(exc.startsOn),
        endsOn: exc.kind === "use_schedule" ? toDbDateOrNull(exc.endsOn) : toDbDate(exc.endsOn),
        scheduleId: exc.kind === "use_schedule" ? exc.scheduleId : null,
        services: exc.kind === "different_hours" ? jsonOrNull(exc.services) : Prisma.DbNull,
        pacingCap: exc.kind === "different_hours" ? (exc.pacingCap ?? null) : null,
        bookingOpensAt: exc.kind !== "closed" ? toInstantOrNull(exc.bookingOpensAt) : null,
        source: exc.source,
        holidayKey: exc.holidayKey ?? null,
        guestMessage: exc.guestMessage ?? null,
        staffNote: exc.staffNote ?? null,
        expiresAt: toInstantOrNull(exc.expiresAt),
        createdBy: ruleCreatedBy.get(exc.id) ?? actorId,
        createdAt: new Date(baseMs + idx),
        deletedAt: toInstantOrNull(exc.deletedAt),
      })),
    });
  }

  if (config.availabilityBlocks.length > 0) {
    await tx.availabilityBlock.createMany({
      data: config.availabilityBlocks.map((blk, idx) => ({
        id: blk.id,
        venueId,
        targetKind: blk.targetKind,
        venueServiceId: blk.targetKind === "service" ? blk.venueServiceId : null,
        channels: blk.targetKind === "channel" ? [...blk.channels] : [],
        sectionId: blk.targetKind === "section" ? blk.sectionId : null,
        startsOn: toDbDate(blk.startsOn),
        endsOn: toDbDateOrNull(blk.endsOn),
        repeatWeekdays: [...blk.repeatWeekdays],
        excludedDates: blk.excludedDates.map(toDbDate),
        window: jsonOrNull(blk.window),
        source: blk.source,
        guestMessage: blk.guestMessage ?? null,
        staffNote: blk.staffNote ?? null,
        expiresAt: toInstantOrNull(blk.expiresAt),
        createdBy: ruleCreatedBy.get(blk.id) ?? actorId,
        createdAt: new Date(baseMs + idx),
        deletedAt: toInstantOrNull(blk.deletedAt),
      })),
    });
  }

  // Deduplicate join rows by (blockId, tableId).
  const joinSeen = new Set<string>();
  const joinRows: Array<{ blockId: string; tableId: string; venueId: string }> = [];
  for (const jt of config.availabilityBlockTables) {
    const key = `${jt.blockId}:${jt.tableId}`;
    if (joinSeen.has(key)) continue;
    joinSeen.add(key);
    joinRows.push({ blockId: jt.blockId, tableId: jt.tableId, venueId });
  }
  if (joinRows.length > 0) {
    await tx.availabilityBlockTable.createMany({ data: joinRows });
  }

  // Backfill ClosureOutcome.{dateExceptionId, availabilityBlockId}.
  const exceptionIds = new Set(config.dateExceptions.map((e) => e.id));
  const blockIds = new Set(config.availabilityBlocks.map((b) => b.id));
  const updates = resolveOutcomeBackfill(
    outcomes,
    folded.ruleIdMap,
    folded.reconciliations,
    exceptionIds,
    blockIds
  );

  // Batch updates by target + targetId.
  const grouped = new Map<
    string,
    { target: "date_exception" | "availability_block"; targetId: string; outcomeIds: string[] }
  >();
  for (const u of updates) {
    const key = `${u.target}:${u.targetId}`;
    const entry = grouped.get(key);
    if (entry) entry.outcomeIds.push(u.outcomeId);
    else grouped.set(key, { target: u.target, targetId: u.targetId, outcomeIds: [u.outcomeId] });
  }
  for (const group of grouped.values()) {
    await tx.closureOutcome.updateMany({
      where: { venueId, id: { in: group.outcomeIds } },
      data:
        group.target === "date_exception"
          ? { dateExceptionId: group.targetId, availabilityBlockId: null }
          : { dateExceptionId: null, availabilityBlockId: group.targetId },
    });
  }

  return {
    venueServices: config.venueServices.length,
    weeklySchedules: config.weeklySchedules.length,
    weeklyScheduleServices: config.weeklyScheduleServices.length,
    dateExceptions: config.dateExceptions.length,
    availabilityBlocks: config.availabilityBlocks.length,
    availabilityBlockTables: joinRows.length,
    closureOutcomesBackfilled: updates.length,
  };
}

interface LoadedV1ForFold {
  venue: {
    ianaTimezone: string;
    settings: unknown;
    operatingHours: unknown;
    availabilityVersion: number;
  };
  source: FoldMigrationSource;
  v1Config: AvailabilityConfig;
  unreadable?: { reason: string; detail: string };
  outcomes: ClosureOutcomeForBackfill[];
  softDeletedDateRules: SoftDeletedV1DateRule[];
  ruleMetadata: Map<string, V1DateRuleMetadata>;
  ruleCreatedBy: Map<string, string>;
  sectionMembership: ReadonlyMap<string, readonly string[]>;
}

async function loadV1StateForFold(
  tx: Pick<
    SyncTxDb,
    | "venue"
    | "schedule"
    | "venueService"
    | "scheduleService"
    | "scheduleAssignment"
    | "dateRule"
    | "closureOutcome"
    | "floorPlanSection"
  >,
  venueId: string,
  now: Date
): Promise<LoadedV1ForFold | null> {
  const [
    venue,
    schedules,
    venueServices,
    scheduleServices,
    assignments,
    liveDateRules,
    outcomes,
    sections,
  ] = await Promise.all([
    tx.venue.findUnique({
      where: { id: venueId },
      select: {
        ianaTimezone: true,
        settings: true,
        operatingHours: true,
        availabilityVersion: true,
      },
    }),
    tx.schedule.findMany({ where: { venueId } }),
    tx.venueService.findMany({ where: { venueId }, orderBy: { position: "asc" } }),
    tx.scheduleService.findMany({ where: { venueId } }),
    tx.scheduleAssignment.findMany({ where: { venueId } }),
    tx.dateRule.findMany({
      where: { venueId, deletedAt: null },
      orderBy: { createdAt: "asc" },
      include: SECTION_RULE_INCLUDE,
    }),
    tx.closureOutcome.findMany({
      where: { venueId },
      select: {
        id: true,
        dateRuleId: true,
        reservation: { select: { date: true } },
      },
    }),
    loadSectionIndex(tx, venueId),
  ]);

  if (!venue) return null;

  const warnings: SnapshotWarning[] = [];
  const storedConfig = parseConfigRows(
    { schedules, venueServices, scheduleServices, assignments, dateRules: liveDateRules },
    warnings
  );

  const ruleMetadata = new Map<string, V1DateRuleMetadata>();
  const ruleCreatedBy = new Map<string, string>();
  const liveRuleIds = new Set<string>();
  for (const row of liveDateRules as RawDateRuleWithMeta[]) {
    liveRuleIds.add(row.id);
    ruleMetadata.set(row.id, {
      source: toRuleSource(row.source),
      holidayKey: row.holidayKey ?? null,
      bookingOpensAt: row.bookingOpensAt ? row.bookingOpensAt.toISOString() : null,
      createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
    });
    if (row.createdBy) ruleCreatedBy.set(row.id, row.createdBy);
  }

  const missingOutcomeRuleIds = [
    ...new Set(outcomes.map((o) => o.dateRuleId).filter((id) => !liveRuleIds.has(id))),
  ];
  const softDeletedDateRules: SoftDeletedV1DateRule[] = [];
  if (missingOutcomeRuleIds.length > 0) {
    const deletedRows = (await tx.dateRule.findMany({
      where: { venueId, id: { in: missingOutcomeRuleIds }, deletedAt: { not: null } },
      include: SECTION_RULE_INCLUDE,
    })) as RawDateRuleWithMeta[];
    for (const row of deletedRows) {
      if (row.createdBy) ruleCreatedBy.set(row.id, row.createdBy);
      const parsed = parseSoftDeletedDateRule(row);
      if (parsed) softDeletedDateRules.push(parsed);
    }
  }

  let source: FoldMigrationSource;
  let v1Config: AvailabilityConfig;
  let unreadable: { reason: string; detail: string } | undefined;

  if (hasRegularSchedule(storedConfig)) {
    source = "rows";
    v1Config = storedConfig;
  } else {
    const plan = planVenueMigration(venue, now, legacyIds(venueId), { lenient: true });
    if (plan.kind === "migrate") {
      source = "legacy";
      v1Config = withStored(plan.config, storedConfig);
    } else if (plan.reason === "no_hours") {
      source = "empty";
      v1Config = storedConfig;
    } else {
      source = "unreadable";
      v1Config = storedConfig;
      unreadable = { reason: plan.reason, detail: plan.detail };
    }
  }

  return {
    venue,
    source,
    v1Config,
    ...(unreadable ? { unreadable } : {}),
    outcomes,
    softDeletedDateRules,
    ruleMetadata,
    ruleCreatedBy,
    sectionMembership: sections.membership,
  };
}

/**
 * Ensures any live V1 DateRule referenced by a ClosureOutcome that was completely
 * subsumed during block reconciliation is preserved as a soft-deleted V2 row so
 * ClosureOutcome FK backfill never drops a link.
 */
function preserveSubsumedOutcomeRules(
  v1Config: AvailabilityConfig,
  folded: FoldV1ToV2Result,
  outcomes: readonly ClosureOutcomeForBackfill[],
  ruleMetadata: ReadonlyMap<string, V1DateRuleMetadata>,
  nowIso: string
): FoldV1ToV2Result {
  const existingExceptionIds = new Set(folded.config.dateExceptions.map((e) => e.id));
  const existingBlockIds = new Set(folded.config.availabilityBlocks.map((b) => b.id));
  const unresolvedRuleIds = new Set<string>();

  for (const outcome of outcomes) {
    if (folded.ruleIdMap.has(outcome.dateRuleId)) continue;
    const rec = folded.reconciliations.find((r) => r.sourceRuleIds.includes(outcome.dateRuleId));
    const targetId = rec?.targetIds[0];
    if (targetId && (existingExceptionIds.has(targetId) || existingBlockIds.has(targetId))) {
      continue;
    }
    unresolvedRuleIds.add(outcome.dateRuleId);
  }
  if (unresolvedRuleIds.size === 0) return folded;

  const extraSoftDeleted: SoftDeletedV1DateRule[] = [];
  for (const r of v1Config.dateRules) {
    if (!unresolvedRuleIds.has(r.id)) continue;
    const meta = ruleMetadata.get(r.id);
    extraSoftDeleted.push({
      ...r,
      deletedAt: nowIso,
      source: meta?.source,
      holidayKey: meta?.holidayKey ?? null,
      bookingOpensAt: meta?.bookingOpensAt ?? null,
    });
  }
  if (extraSoftDeleted.length === 0) return folded;

  // Map extra soft-deleted rules through a minimal fold call to reuse exact mapping logic.
  const emptyScheduleIds = new Set(folded.config.weeklySchedules.map((s) => s.id));
  const extraExceptions: DateException[] = [];
  const extraBlocks: AvailabilityBlock[] = [];
  const extraBlockTables: Array<{ blockId: string; tableId: string }> = [];
  const nextMap = new Map(folded.ruleIdMap);

  for (const rule of extraSoftDeleted) {
    if (
      rule.kind === "closure" &&
      rule.targetKind === "venue" &&
      rule.window == null &&
      rule.repeat == null &&
      rule.endsOn != null
    ) {
      extraExceptions.push({
        id: rule.id,
        kind: "closed",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn,
        source: rule.source === "holiday" || rule.source === "tonight" ? rule.source : "manual",
        holidayKey: rule.holidayKey ?? null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        deletedAt: rule.deletedAt,
      });
      nextMap.set(rule.id, { target: "date_exception", ids: [rule.id] });
    } else if (rule.kind === "use_schedule" && emptyScheduleIds.has(rule.useScheduleId)) {
      extraExceptions.push({
        id: rule.id,
        kind: "use_schedule",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? null,
        scheduleId: rule.useScheduleId,
        bookingOpensAt: rule.bookingOpensAt ?? null,
        source: rule.source === "holiday" || rule.source === "tonight" ? rule.source : "manual",
        holidayKey: rule.holidayKey ?? null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        deletedAt: rule.deletedAt,
      });
      nextMap.set(rule.id, { target: "date_exception", ids: [rule.id] });
    } else if (rule.kind === "closure" || rule.kind === "tonight") {
      const common = {
        id: rule.id,
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? null,
        repeatWeekdays: [...(rule.repeat?.weekdays ?? [])],
        excludedDates: [] as ServiceDate[],
        window: rule.window
          ? { version: 1 as const, from: rule.window.from, to: rule.window.to }
          : null,
        source:
          rule.kind === "tonight" ? ("tonight" as const) : (rule.source ?? ("manual" as const)),
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        expiresAt: rule.kind === "tonight" ? (rule.expiresAt ?? null) : null,
        deletedAt: rule.deletedAt,
      };
      if (rule.targetKind === "service" && rule.venueServiceId) {
        extraBlocks.push({ ...common, targetKind: "service", venueServiceId: rule.venueServiceId });
      } else if (rule.targetKind === "booking") {
        extraBlocks.push({
          ...common,
          targetKind: "channel",
          channels:
            rule.bookingTypes && rule.bookingTypes.length > 0
              ? [...rule.bookingTypes]
              : ["online", "phone", "waitlist"],
        });
      } else if (rule.targetKind === "tables" && rule.sectionId) {
        extraBlocks.push({ ...common, targetKind: "section", sectionId: rule.sectionId });
      } else if (rule.targetKind === "tables") {
        const tableIds = [...new Set(rule.tableIds ?? [])];
        extraBlocks.push({ ...common, targetKind: "table", tableIds });
        for (const tid of tableIds) extraBlockTables.push({ blockId: rule.id, tableId: tid });
      } else {
        extraBlocks.push({ ...common, targetKind: "venue" });
      }
      nextMap.set(rule.id, { target: "availability_block", ids: [rule.id] });
    }
  }

  return {
    config: {
      ...folded.config,
      dateExceptions: [...folded.config.dateExceptions, ...extraExceptions],
      availabilityBlocks: [...folded.config.availabilityBlocks, ...extraBlocks],
      availabilityBlockTables: [...folded.config.availabilityBlockTables, ...extraBlockTables],
    },
    ruleIdMap: nextMap,
    reconciliations: folded.reconciliations,
  };
}

/**
 * Migrates one venue from V1 to V2 inside a single venue-scoped RLS transaction
 * (`inVenueTransaction`).
 *
 * - Dry-run (`apply: false`): folds in memory, runs 368-day `compareResolvedDays`,
 *   writes nothing.
 * - Apply (`apply: true`): persists V2 rows, backfills `ClosureOutcome` V2 FKs,
 *   re-reads persisted V2 rows via `loadAvailabilitySnapshotV2`, and runs
 *   `assertResolvedDayEquality` across the 368-day horizon **inside the
 *   transaction before commit**. Rolls back automatically on any mismatch.
 */
export async function foldVenue(
  prisma: PrismaClient,
  venueId: string,
  options: FoldVenueOptions
): Promise<FoldVenueOutcome> {
  const now = options.now ?? new Date();
  const force = options.force ?? false;
  const pipelineSampleMode = options.pipelineSampleMode ?? "all-dates";

  try {
    return await inVenueTransaction(prisma, venueId, async (tx): Promise<FoldVenueOutcome> => {
      const db = tx as unknown as SyncTxDb & SnapshotDbV2;
      const venue = await db.venue.findUnique({
        where: { id: venueId },
        select: { id: true },
      });
      if (!venue) return { venueId, outcome: "not_found" };

      const existingV2 = await db.weeklySchedule.count({
        where: { venueId, isDefault: true, archivedAt: null },
      });
      if (existingV2 > 0 && !force) {
        return { venueId, outcome: "already_migrated" };
      }

      const loaded = await loadV1StateForFold(db, venueId, now);
      if (!loaded) return { venueId, outcome: "not_found" };
      if (loaded.source === "empty") {
        return { venueId, outcome: "empty", source: "empty" };
      }
      if (loaded.source === "unreadable") {
        return {
          venueId,
          outcome: "unreadable",
          source: "unreadable",
          reason: loaded.unreadable?.reason ?? "unreadable",
          detail: loaded.unreadable?.detail ?? "",
        };
      }

      const source = loaded.source;
      const today = civilDateIn(now, loaded.venue.ianaTimezone);
      const fromDate = addDays(today, -1);
      const toDate = computeHorizonEnd(loaded.v1Config, today);

      const rawFolded = foldV1ToV2(loaded.v1Config, {
        today,
        horizonEnd: toDate,
        softDeletedDateRules: loaded.softDeletedDateRules,
        ruleMetadata: loaded.ruleMetadata,
        newId: (prefix) => `${prefix}_${randomUUID()}`,
        nowIso: now.toISOString(),
      });
      const folded = preserveSubsumedOutcomeRules(
        loaded.v1Config,
        rawFolded,
        loaded.outcomes,
        loaded.ruleMetadata,
        now.toISOString()
      );

      const previewCounts: FoldRowCounts = {
        venueServices: folded.config.venueServices.length,
        weeklySchedules: folded.config.weeklySchedules.length,
        weeklyScheduleServices: folded.config.weeklyScheduleServices.length,
        dateExceptions: folded.config.dateExceptions.length,
        availabilityBlocks: folded.config.availabilityBlocks.length,
        availabilityBlockTables: folded.config.availabilityBlockTables.length,
        closureOutcomesBackfilled: resolveOutcomeBackfill(
          loaded.outcomes,
          folded.ruleIdMap,
          folded.reconciliations,
          new Set(folded.config.dateExceptions.map((e) => e.id)),
          new Set(folded.config.availabilityBlocks.map((b) => b.id))
        ).length,
      };

      const v1Snapshot: AvailabilitySnapshot = {
        timezone: loaded.venue.ianaTimezone,
        config: loaded.v1Config,
      };

      if (!options.apply) {
        const v2Preview: AvailabilitySnapshotV2 = {
          timezone: loaded.venue.ianaTimezone,
          config: folded.config,
          sectionMembership: loaded.sectionMembership,
        };
        const mismatches = compareResolvedDays(v1Snapshot, v2Preview, fromDate, toDate, now, {
          sectionMembership: loaded.sectionMembership,
          pipelineSampleMode,
        });
        if (mismatches.length > 0) {
          return {
            venueId,
            outcome: "mismatch",
            source,
            counts: previewCounts,
            reconciliations: folded.reconciliations,
            mismatches,
          };
        }
        return {
          venueId,
          outcome: "would_migrate",
          source,
          counts: previewCounts,
          reconciliations: folded.reconciliations,
        };
      }

      if (force) {
        await clearV2RowsForVenue(db, venueId);
      }

      const counts = await writeFoldedV2Rows(
        db,
        venueId,
        folded,
        loaded.outcomes,
        loaded.ruleCreatedBy,
        now,
        FOLD_MIGRATION_ACTOR
      );

      if (options.onBeforeVerify) {
        await options.onBeforeVerify(tx);
      }

      // Re-read persisted V2 rows through `loadAvailabilitySnapshotV2` inside the
      // transaction and assert 368-day parity before commit.
      const persistedV2 = await loadAvailabilitySnapshotV2(venueId, fromDate, toDate, now, {
        db,
      });
      const v1BookingSnapshot: BookingSnapshot = {
        timezone: loaded.venue.ianaTimezone,
        config: loaded.v1Config,
        tables: persistedV2.snapshot.tables,
        ...(persistedV2.snapshot.combinations
          ? { combinations: persistedV2.snapshot.combinations }
          : {}),
        reservations: persistedV2.snapshot.reservations,
        holds: persistedV2.snapshot.holds,
        settings: persistedV2.snapshot.settings,
      };

      try {
        assertResolvedDayEquality(v1BookingSnapshot, persistedV2.snapshot, fromDate, toDate, now, {
          sectionMembership: loaded.sectionMembership,
          pipelineSampleMode,
        });
      } catch (err) {
        const mismatches = compareResolvedDays(
          v1BookingSnapshot,
          persistedV2.snapshot,
          fromDate,
          toDate,
          now,
          { sectionMembership: loaded.sectionMembership, pipelineSampleMode }
        );
        throw new FoldEqualityMismatchError(
          venueId,
          source,
          counts,
          folded.reconciliations,
          mismatches,
          err instanceof Error ? err.message : String(err)
        );
      }

      return {
        venueId,
        outcome: "migrated",
        source,
        counts,
        reconciliations: folded.reconciliations,
      };
    });
  } catch (error) {
    if (error instanceof FoldEqualityMismatchError) {
      return {
        venueId: error.venueId,
        outcome: "mismatch",
        source: error.source,
        counts: error.counts,
        reconciliations: error.reconciliations,
        mismatches: error.mismatches,
      };
    }
    throw error;
  }
}

/**
 * Dual-write hook called inside `commitSave`'s existing transaction when
 * `AVAILABILITY_CONFIG_V2_DUAL_WRITE === "true"`.
 *
 * Mirrors the post-mutation V1 state (covering `saveAvailabilityConfig`,
 * `closure-command`, `tonight-command`, `section-closure-materialise`, and
 * `availability-changes` revert) into V2 in the same transaction, including
 * `ClosureOutcome.{dateExceptionId, availabilityBlockId}` backfill.
 */
export async function syncVenueV1ToV2InTransaction(
  tx: Partial<V2RowDb> &
    Pick<
      SyncTxDb,
      | "venue"
      | "schedule"
      | "venueService"
      | "scheduleService"
      | "scheduleAssignment"
      | "dateRule"
      | "closureOutcome"
      | "floorPlanSection"
    >,
  venueId: string,
  now: Date,
  actorId: string
): Promise<void> {
  if (
    !tx.weeklySchedule ||
    !tx.weeklyScheduleService ||
    !tx.dateException ||
    !tx.availabilityBlock ||
    !tx.availabilityBlockTable
  ) {
    throw new Error(
      "AVAILABILITY_CONFIG_V2_DUAL_WRITE is enabled, but transaction client is missing V2 Prisma delegates."
    );
  }
  const db = tx as SyncTxDb;
  const loaded = await loadV1StateForFold(db, venueId, now);
  if (!loaded) return;

  await clearV2RowsForVenue(db, venueId);
  if (loaded.source === "empty" || loaded.source === "unreadable") {
    return;
  }

  const today = civilDateIn(now, loaded.venue.ianaTimezone);
  const horizonEnd = computeHorizonEnd(loaded.v1Config, today);
  const rawFolded = foldV1ToV2(loaded.v1Config, {
    today,
    horizonEnd,
    softDeletedDateRules: loaded.softDeletedDateRules,
    ruleMetadata: loaded.ruleMetadata,
    newId: (prefix) => `${prefix}_${randomUUID()}`,
    nowIso: now.toISOString(),
  });
  const folded = preserveSubsumedOutcomeRules(
    loaded.v1Config,
    rawFolded,
    loaded.outcomes,
    loaded.ruleMetadata,
    now.toISOString()
  );

  await writeFoldedV2Rows(db, venueId, folded, loaded.outcomes, loaded.ruleCreatedBy, now, actorId);
}

// ── Reverse projection (V2 -> V1) & Emergency Rollback Helper ───────────────

interface DateSpan {
  startsOn: ServiceDate;
  endsOn: ServiceDate | null;
}

function subtractSpanFromList(
  spans: readonly DateSpan[],
  cutStart: ServiceDate,
  cutEnd: ServiceDate | null
): DateSpan[] {
  const out: DateSpan[] = [];
  for (const span of spans) {
    if (cutEnd !== null && cutEnd < span.startsOn) {
      out.push(span);
      continue;
    }
    if (span.endsOn !== null && cutStart > span.endsOn) {
      out.push(span);
      continue;
    }
    if (cutStart > span.startsOn) {
      out.push({ startsOn: span.startsOn, endsOn: addDays(cutStart, -1) });
    }
    if (cutEnd !== null && (span.endsOn === null || cutEnd < span.endsOn)) {
      out.push({ startsOn: addDays(cutEnd, 1), endsOn: span.endsOn });
    }
  }
  return out;
}

function sortBroadestFirst(exceptions: readonly DateException[]): DateException[] {
  const indexed = exceptions.map((exc, idx) => ({ exc, idx }));
  indexed.sort((a, b) => {
    if (intervalStrictlyContains(a.exc, b.exc)) return -1;
    if (intervalStrictlyContains(b.exc, a.exc)) return 1;
    const aOpen = a.exc.endsOn == null ? 0 : 1;
    const bOpen = b.exc.endsOn == null ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.exc.startsOn !== b.exc.startsOn) return a.exc.startsOn < b.exc.startsOn ? -1 : 1;
    return a.idx - b.idx;
  });
  return indexed.map((x) => x.exc);
}

/**
 * Pure reverse projection from V2 folded concepts back to V1 layered tables
 * for pre-Stage-7 emergency rollback safety (ADR-041 §5.4).
 */
export function projectV2ToV1(
  v2: AvailabilityConfigV2,
  options: { newId?: (prefix: string) => string } = {}
): AvailabilityConfig {
  const newId =
    options.newId ??
    (() => {
      const counters = new Map<string, number>();
      return (prefix: string) => {
        const n = (counters.get(prefix) ?? 0) + 1;
        counters.set(prefix, n);
        return `${prefix}_${n}`;
      };
    })();

  const schedules: Schedule[] = v2.weeklySchedules.map((ws) => ({
    id: ws.id,
    name: ws.name,
    kind: ws.isDefault ? "regular" : "alternate",
    isRegular: ws.isDefault,
    archivedAt: ws.archivedAt ?? null,
  }));

  const scheduleServices: ScheduleService[] = [];
  const groupedServices = new Map<string, WeeklyScheduleService[]>();
  for (const row of v2.weeklyScheduleServices) {
    const key = `${row.weeklyScheduleId}:${row.venueServiceId}`;
    const list = groupedServices.get(key);
    if (list) list.push(row);
    else groupedServices.set(key, [row]);
  }

  for (const rows of groupedServices.values()) {
    const first = rows[0]!;
    const days: Array<ServiceHours | null> = Array.from({ length: 7 }, () => null);
    let sharedRules: WeeklyScheduleService["rules"] | undefined;
    for (const row of rows) {
      days[row.weekday] = {
        opensAt: row.opensAt,
        lastSeatingAt: row.lastSeatingAt,
        closesAt: row.closesAt,
        seating: row.seating,
        bookingTypes: [...row.bookingTypes],
      };
      if (!sharedRules && row.rules) sharedRules = row.rules;
    }
    const encoded = encodeWeek([{ venueServiceId: first.venueServiceId, days }], [...ALL_WEEKDAYS]);
    for (const enc of encoded) {
      scheduleServices.push({
        id: newId("ss"),
        scheduleId: first.weeklyScheduleId,
        venueServiceId: enc.venueServiceId,
        opensAt: enc.opensAt,
        lastSeatingAt: enc.lastSeatingAt,
        closesAt: enc.closesAt,
        seating: enc.seating,
        bookingTypes: [...enc.bookingTypes],
        weekdays: [...enc.weekdays],
        dayHours: enc.dayHours,
        ...(sharedRules ? { rules: sharedRules } : {}),
      });
    }
  }

  const assignments: ScheduleAssignment[] = [];
  const defaultSchedule = v2.weeklySchedules.find((s) => s.isDefault && !s.archivedAt);
  if (defaultSchedule) {
    assignments.push({
      id: newId("as"),
      scheduleId: defaultSchedule.id,
      weekdays: [...ALL_WEEKDAYS],
      startsOn: null,
      endsOn: null,
      precedence: 0,
    });
  }

  const dateRules: DateRule[] = [];
  const liveExceptions = sortBroadestFirst(v2.dateExceptions.filter((e) => e.deletedAt == null));

  for (const exc of liveExceptions) {
    // In V1, `closure` always overrides `special_hours`/`use_schedule`, and `special_hours`
    // always overrides `use_schedule`. Split an outer exception around strictly narrower
    // inner exceptions of lower-precedence V1 kinds so V1 matches V2's laminar narrowest-wins.
    let spans: DateSpan[] = [
      {
        startsOn: exc.startsOn,
        endsOn: exc.kind === "use_schedule" ? (exc.endsOn ?? null) : exc.endsOn,
      },
    ];

    if (exc.kind === "closed") {
      for (const inner of liveExceptions) {
        if (inner.id === exc.id || inner.kind === "closed") continue;
        if (intervalStrictlyContains(exc, inner)) {
          spans = subtractSpanFromList(
            spans,
            inner.startsOn,
            inner.kind === "use_schedule" ? (inner.endsOn ?? null) : inner.endsOn
          );
        }
      }
    } else if (exc.kind === "different_hours" && exc.services != null) {
      for (const inner of liveExceptions) {
        if (inner.id === exc.id || inner.kind !== "use_schedule") continue;
        if (intervalStrictlyContains(exc, inner)) {
          spans = subtractSpanFromList(spans, inner.startsOn, inner.endsOn ?? null);
        }
      }
    }

    let usedId = false;
    const nextRuleId = () => {
      if (!usedId) {
        usedId = true;
        return exc.id;
      }
      return newId("dr");
    };

    if (exc.kind === "closed") {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "closure",
          targetKind: "venue",
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          window: null,
          repeat: null,
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
      continue;
    }

    if (exc.kind === "use_schedule") {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "use_schedule",
          targetKind: "venue",
          useScheduleId: exc.scheduleId,
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
      continue;
    }

    // kind === "different_hours"
    if (exc.services != null) {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "special_hours",
          targetKind: "venue",
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          payload: {
            version: 1,
            services: exc.services.services.map((s) => ({
              venueServiceId: s.venueServiceId,
              opensAt: s.opensAt,
              lastSeatingAt: s.lastSeatingAt,
              closesAt: s.closesAt,
              seating: s.seating,
              bookingTypes: [...s.bookingTypes],
            })),
          },
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
    }

    if (exc.pacingCap != null) {
      dateRules.push({
        id: nextRuleId(),
        kind: "tonight",
        targetKind: "venue",
        startsOn: exc.startsOn,
        endsOn: exc.startsOn,
        payload: { version: 1, pacing: { covers: exc.pacingCap } },
        expiresAt: exc.expiresAt ?? null,
        guestMessage: exc.guestMessage ?? null,
        staffNote: exc.staffNote ?? null,
      });
    }
  }

  // AvailabilityBlock -> V1 DateRule (+ skip rows for excludedDates).
  const joinMap = new Map<string, string[]>();
  for (const jt of v2.availabilityBlockTables) {
    const list = joinMap.get(jt.blockId) ?? [];
    list.push(jt.tableId);
    joinMap.set(jt.blockId, list);
  }

  const liveBlocks = v2.availabilityBlocks.filter((b) => b.deletedAt == null);
  for (const blk of liveBlocks) {
    const tableIds =
      blk.targetKind === "table"
        ? [...new Set([...blk.tableIds, ...(joinMap.get(blk.id) ?? [])])]
        : [];

    if (blk.source === "tonight") {
      const stopBand = blk.window
        ? { from: blk.window.from, to: blk.window.to }
        : { from: 0, to: WHOLE_DAY_END };

      if (blk.targetKind === "venue") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "venue",
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else if (blk.targetKind === "service") {
        if (blk.window && blk.window.to >= WHOLE_DAY_END && blk.window.from > 0) {
          dateRules.push({
            id: blk.id,
            kind: "tonight",
            targetKind: "service",
            venueServiceId: blk.venueServiceId,
            startsOn: blk.startsOn,
            endsOn: blk.startsOn,
            payload: { version: 1, closeAt: blk.window.from },
            expiresAt: blk.expiresAt ?? null,
            guestMessage: blk.guestMessage ?? null,
            staffNote: blk.staffNote ?? null,
          });
        } else {
          dateRules.push({
            id: blk.id,
            kind: "closure",
            targetKind: "service",
            venueServiceId: blk.venueServiceId,
            startsOn: blk.startsOn,
            endsOn: blk.startsOn,
            window: blk.window ? { version: 1, from: blk.window.from, to: blk.window.to } : null,
            guestMessage: blk.guestMessage ?? null,
            staffNote: blk.staffNote ?? null,
          });
        }
      } else if (blk.targetKind === "channel") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "booking",
          bookingTypes: [...blk.channels],
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else if (blk.targetKind === "section") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "tables",
          sectionId: blk.sectionId,
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "tables",
          tableIds,
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      }
      continue;
    }

    // Non-tonight block -> V1 closure (+ skip rows for excludedDates).
    const repeat =
      blk.repeatWeekdays.length > 0
        ? { version: 1 as const, weekdays: [...blk.repeatWeekdays] }
        : null;
    const window = blk.window
      ? { version: 1 as const, from: blk.window.from, to: blk.window.to }
      : null;

    const baseClosure = {
      id: blk.id,
      kind: "closure" as const,
      startsOn: blk.startsOn,
      endsOn: blk.endsOn ?? null,
      repeat,
      window,
      guestMessage: blk.guestMessage ?? null,
      staffNote: blk.staffNote ?? null,
    };

    if (blk.targetKind === "venue") {
      dateRules.push({ ...baseClosure, targetKind: "venue" });
    } else if (blk.targetKind === "service") {
      dateRules.push({ ...baseClosure, targetKind: "service", venueServiceId: blk.venueServiceId });
    } else if (blk.targetKind === "channel") {
      dateRules.push({
        ...baseClosure,
        targetKind: "booking",
        bookingTypes: [...blk.channels],
        ...(blk.source === "pause" ? { origin: "pause" as const } : {}),
      });
    } else if (blk.targetKind === "section") {
      dateRules.push({ ...baseClosure, targetKind: "tables", sectionId: blk.sectionId });
    } else {
      dateRules.push({ ...baseClosure, targetKind: "tables", tableIds });
    }

    for (const exDate of blk.excludedDates) {
      dateRules.push({
        id: newId("dr-skip"),
        kind: "skip",
        targetKind: "venue",
        startsOn: exDate,
        endsOn: exDate,
        seriesId: blk.id,
      });
    }
  }

  return {
    venueServices: v2.venueServices,
    schedules,
    scheduleServices,
    assignments,
    dateRules,
  };
}

export type RollbackVenueOutcome =
  | {
      venueId: string;
      outcome: "would_rollback" | "rolled_back";
      counts: {
        schedules: number;
        scheduleServices: number;
        assignments: number;
        dateRules: number;
      };
    }
  | { venueId: string; outcome: "no_v2_config" | "not_found" }
  | { venueId: string; outcome: "mismatch"; mismatches: EqualityMismatch[] };

class RollbackMismatchError extends Error {
  constructor(
    readonly venueId: string,
    readonly mismatches: EqualityMismatch[],
    message: string
  ) {
    super(message);
    this.name = "RollbackMismatchError";
  }
}

export interface RollbackVenueOptions {
  apply: boolean;
  now?: Date;
  pipelineSampleMode?: AssertResolvedDayEqualityOptions["pipelineSampleMode"];
}

/**
 * Projects a venue's V2 tables back into V1 tables inside a single venue-scoped
 * transaction and verifies 368-day reverse equality before commit (ADR-041 §5.4).
 */
export async function rollbackVenueToV1(
  prisma: PrismaClient,
  venueId: string,
  options: RollbackVenueOptions
): Promise<RollbackVenueOutcome> {
  const now = options.now ?? new Date();
  const pipelineSampleMode = options.pipelineSampleMode ?? "all-dates";

  try {
    return await inVenueTransaction(prisma, venueId, async (tx): Promise<RollbackVenueOutcome> => {
      const db = tx as unknown as SyncTxDb & Pick<PrismaClient, "dateRuleTable"> & SnapshotDbV2;
      const venue = await db.venue.findUnique({
        where: { id: venueId },
        select: { ianaTimezone: true },
      });
      if (!venue) return { venueId, outcome: "not_found" };

      const [storedV2, sections] = await Promise.all([
        readStoredConfigV2(db, venueId),
        loadSectionIndex(db, venueId),
      ]);
      const hasDefault = storedV2.config.weeklySchedules.some((s) => s.isDefault && !s.archivedAt);
      if (!hasDefault) return { venueId, outcome: "no_v2_config" };

      const v2ConfigForProject: AvailabilityConfigV2 = {
        venueServices: storedV2.config.venueServices,
        weeklySchedules: storedV2.config.weeklySchedules,
        weeklyScheduleServices: storedV2.config.weeklyScheduleServices,
        dateExceptions: storedV2.config.dateExceptions,
        availabilityBlocks: storedV2.config.availabilityBlocks as AvailabilityBlock[],
        availabilityBlockTables: storedV2.config.availabilityBlockTables,
      };
      const projectedV1 = projectV2ToV1(v2ConfigForProject, {
        newId: (prefix) => `${prefix}_${randomUUID()}`,
      });

      const today = civilDateIn(now, venue.ianaTimezone);
      const fromDate = addDays(today, -1);
      const toDate = computeHorizonEnd(projectedV1, today);
      const counts = {
        schedules: projectedV1.schedules.length,
        scheduleServices: projectedV1.scheduleServices.length,
        assignments: projectedV1.assignments.length,
        dateRules: projectedV1.dateRules.length,
      };

      const v2Snapshot: AvailabilitySnapshotV2 = {
        timezone: venue.ianaTimezone,
        config: storedV2.config,
        sectionMembership: sections.membership,
      };

      if (!options.apply) {
        const mismatches = compareResolvedDays(
          { timezone: venue.ianaTimezone, config: projectedV1 },
          v2Snapshot,
          fromDate,
          toDate,
          now,
          { sectionMembership: sections.membership, pipelineSampleMode }
        );
        if (mismatches.length > 0) {
          return { venueId, outcome: "mismatch", mismatches };
        }
        return { venueId, outcome: "would_rollback", counts };
      }

      // Apply reverse projection into V1 tables without breaking existing ClosureOutcome FKs:
      // 1. Replace scheduleAssignments & scheduleServices.
      await db.scheduleAssignment.deleteMany({ where: { venueId } });
      await db.scheduleService.deleteMany({ where: { venueId } });

      // 2. Archive/demote existing schedules first to satisfy one-regular unique index.
      const existingSchedules = await db.schedule.findMany({
        where: { venueId },
        select: { id: true },
      });
      const projectedScheduleIds = new Set(projectedV1.schedules.map((s) => s.id));
      for (const existing of existingSchedules) {
        await db.schedule.update({
          where: { id: existing.id },
          data: {
            isRegular: false,
            ...(!projectedScheduleIds.has(existing.id) ? { archivedAt: now } : {}),
          },
        });
      }
      for (const s of projectedV1.schedules) {
        await db.schedule.upsert({
          where: { id: s.id },
          create: {
            id: s.id,
            venueId,
            name: s.name,
            kind: s.kind,
            isRegular: s.isRegular,
            archivedAt: toInstantOrNull(s.archivedAt),
          },
          update: {
            name: s.name,
            kind: s.kind,
            isRegular: s.isRegular,
            archivedAt: toInstantOrNull(s.archivedAt),
          },
        });
      }

      if (projectedV1.scheduleServices.length > 0) {
        await db.scheduleService.createMany({
          data: projectedV1.scheduleServices.map((s) => ({
            id: s.id,
            venueId,
            scheduleId: s.scheduleId,
            venueServiceId: s.venueServiceId,
            opensAt: s.opensAt,
            lastSeatingAt: s.lastSeatingAt,
            closesAt: s.closesAt,
            seating: json(s.seating),
            bookingTypes: [...s.bookingTypes],
            weekdays: [...s.weekdays],
            dayHours: json(s.dayHours),
            rules: json(s.rules ?? {}),
          })),
        });
      }

      if (projectedV1.assignments.length > 0) {
        await db.scheduleAssignment.createMany({
          data: projectedV1.assignments.map((a) => ({
            id: a.id,
            venueId,
            scheduleId: a.scheduleId,
            weekdays: [...a.weekdays],
            startsOn: toDbDateOrNull(a.startsOn),
            endsOn: toDbDateOrNull(a.endsOn),
            precedence: a.precedence,
          })),
        });
      }

      // 3. Soft-delete V1 DateRules not in the projection (never hard-delete: ClosureOutcome FK).
      const projectedRuleIds = projectedV1.dateRules.map((r) => r.id);
      await db.dateRule.updateMany({
        where: {
          venueId,
          deletedAt: null,
          ...(projectedRuleIds.length > 0 ? { id: { notIn: projectedRuleIds } } : {}),
        },
        data: { deletedAt: now },
      });

      const baseMs = now.getTime();
      for (const [idx, r] of projectedV1.dateRules.entries()) {
        const data = {
          kind: r.kind,
          targetKind: r.targetKind,
          venueServiceId: r.venueServiceId ?? null,
          bookingTypes: r.bookingTypes ?? [],
          sectionId: r.sectionId ?? null,
          startsOn: toDbDate(r.startsOn),
          endsOn: toDbDateOrNull(r.endsOn),
          repeat: jsonOrNull(r.repeat),
          window: jsonOrNull(r.window),
          payload: json("payload" in r ? r.payload : {}),
          useScheduleId: r.kind === "use_schedule" ? r.useScheduleId : null,
          seriesId: r.seriesId ?? null,
          source:
            r.kind === "tonight"
              ? ("tonight" as const)
              : r.origin === "pause"
                ? ("pause" as const)
                : ("manual" as const),
          guestMessage: r.guestMessage ?? null,
          staffNote: r.staffNote ?? null,
          expiresAt: r.kind === "tonight" ? toInstantOrNull(r.expiresAt) : null,
          createdAt: new Date(baseMs + idx),
          deletedAt: null,
        };
        await db.dateRule.upsert({
          where: { id: r.id },
          create: { id: r.id, venueId, createdBy: FOLD_MIGRATION_ACTOR, ...data },
          update: data,
        });
        await db.dateRuleTable.deleteMany({ where: { venueId, dateRuleId: r.id } });
        const tableIds = r.sectionId ? [] : (r.tableIds ?? []);
        if (tableIds.length > 0) {
          await db.dateRuleTable.createMany({
            data: tableIds.map((tableId) => ({ dateRuleId: r.id, tableId, venueId })),
          });
        }
      }

      // 4. Re-read persisted V1 rows and assert 368-day reverse equality before commit.
      const [schedules, venueServices, scheduleServices, assignments, dateRules] =
        await Promise.all([
          db.schedule.findMany({ where: { venueId } }),
          db.venueService.findMany({ where: { venueId }, orderBy: { position: "asc" } }),
          db.scheduleService.findMany({ where: { venueId } }),
          db.scheduleAssignment.findMany({ where: { venueId } }),
          db.dateRule.findMany({
            where: { venueId, deletedAt: null },
            orderBy: { createdAt: "asc" },
            include: SECTION_RULE_INCLUDE,
          }),
        ]);
      const warnings: SnapshotWarning[] = [];
      const persistedV1 = parseConfigRows(
        { schedules, venueServices, scheduleServices, assignments, dateRules },
        warnings
      );

      try {
        assertResolvedDayEquality(
          { timezone: venue.ianaTimezone, config: persistedV1 },
          v2Snapshot,
          fromDate,
          toDate,
          now,
          { sectionMembership: sections.membership, pipelineSampleMode }
        );
      } catch (err) {
        const mismatches = compareResolvedDays(
          { timezone: venue.ianaTimezone, config: persistedV1 },
          v2Snapshot,
          fromDate,
          toDate,
          now,
          { sectionMembership: sections.membership, pipelineSampleMode }
        );
        throw new RollbackMismatchError(
          venueId,
          mismatches,
          err instanceof Error ? err.message : String(err)
        );
      }

      return { venueId, outcome: "rolled_back", counts };
    });
  } catch (error) {
    if (error instanceof RollbackMismatchError) {
      return { venueId: error.venueId, outcome: "mismatch", mismatches: error.mismatches };
    }
    throw error;
  }
}
