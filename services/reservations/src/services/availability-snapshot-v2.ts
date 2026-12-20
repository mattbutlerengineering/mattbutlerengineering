import {
  AvailabilityBlockSchema,
  DateExceptionSchema,
  VenueServiceSchema,
  WeeklyScheduleSchema,
  WeeklyScheduleServiceSchema,
} from "@mbe/types";
import type {
  AvailabilityBlock,
  AvailabilityBlockTable,
  DateException,
  VenueService,
  VenueSettings,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import { activeHoldWindow, addDays, expandSectionBlocks, foldV1ToV2 } from "@mbe/availability";
import type {
  AvailabilityConfigV2WithExpandedBlocks,
  BookingSnapshotV2,
  EngineSettings,
  ServiceDate,
} from "@mbe/availability";
import type {
  PrismaClient,
  VenueService as VenueServiceRow,
  WeeklySchedule as WeeklyScheduleRow,
  WeeklyScheduleService as WeeklyScheduleServiceRow,
} from "../generated/prisma/index.js";
import { civilDateIn, planVenueMigration } from "./availability-migration.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { prisma } from "./database.js";
import { NOT_BOOKED_STATUSES } from "./slot-rules.js";
import {
  SNAPSHOT_QUERY_CONCURRENCY,
  VenueNotFoundError,
  createSnapshotLimiter,
  type SnapshotLogger,
  type SnapshotWarning,
} from "./availability-snapshot-shared.js";

/**
 * V2 availability snapshot loader (ADR-041 Stage 3, #12837).
 *
 * Reads the folded V2 tables (`weekly_schedules`, `weekly_schedule_services`,
 * `date_exceptions`, `availability_blocks`, `availability_block_tables`) under
 * the venue-scoped Prisma client and builds the `BookingSnapshotV2` shape
 * consumed by `resolveDayV2`, `runPipelineV2`, and `assertResolvedDayEquality`.
 */

const ALL_BLOCK_CHANNELS = ["online", "phone", "waitlist"] as const;

const toServiceDate = (d: Date): ServiceDate => d.toISOString().slice(0, 10);
const toIso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

const SECTION_BLOCK_INCLUDE = {
  tables: { select: { tableId: true } },
  section: { select: { tables: { select: { id: true } } } },
} as const;

export type ConfigRowV2Db = Pick<
  PrismaClient,
  | "venueService"
  | "weeklySchedule"
  | "weeklyScheduleService"
  | "dateException"
  | "availabilityBlock"
>;

export type SnapshotDbV2 = ConfigRowV2Db &
  Pick<PrismaClient, "venue" | "table" | "reservation" | "reservationHold"> & {
    tableCombination?: PrismaClient["tableCombination"];
  };

export interface LoadSnapshotV2Options {
  /** Defaults to the venue-scoped service client; tests and transactions inject their own. */
  db?: SnapshotDbV2;
  /** Receives one `availability_v2_snapshot_row_invalid` entry per warning. */
  logger?: SnapshotLogger;
}

export interface LoadedSnapshotV2 {
  snapshot: BookingSnapshotV2;
  version: number;
  warnings: SnapshotWarning[];
  hasDefaultSchedule: boolean;
  source: "rows" | "legacy" | "none";
  unconfigured: boolean;
  venueSettings: VenueSettings | null;
}

export interface DateExceptionRow {
  id: string;
  kind: string;
  startsOn: Date;
  endsOn: Date | null;
  scheduleId: string | null;
  services: unknown;
  pacingCap: number | null;
  bookingOpensAt: Date | null;
  source: string;
  holidayKey: string | null;
  guestMessage: string | null;
  staffNote: string | null;
  expiresAt: Date | null;
  deletedAt: Date | null;
}

export interface AvailabilityBlockRow {
  id: string;
  targetKind: string;
  venueServiceId: string | null;
  channels: string[];
  sectionId: string | null;
  section?: { tables: { id: string }[] } | null;
  startsOn: Date;
  endsOn: Date | null;
  repeatWeekdays: number[];
  excludedDates: Date[];
  window: unknown;
  source: string;
  guestMessage: string | null;
  staffNote: string | null;
  expiresAt: Date | null;
  deletedAt: Date | null;
  tables: { tableId: string }[];
}

export interface ConfigRowsV2 {
  venueServices: VenueServiceRow[];
  weeklySchedules: WeeklyScheduleRow[];
  weeklyScheduleServices: WeeklyScheduleServiceRow[];
  dateExceptions: DateExceptionRow[];
  availabilityBlocks: AvailabilityBlockRow[];
}

type RowSchema<T> = {
  safeParse(
    value: unknown
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } };
};

function failureReason(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const first = issues[0];
  if (!first) return "invalid row";
  const path = first.path.map(String).join(".");
  return path ? `${path}: ${first.message}` : first.message;
}

function parseRows<T>(
  table: string,
  schema: RowSchema<T>,
  candidates: readonly { id: string; value: unknown }[],
  warnings: SnapshotWarning[],
  onInvalid?: (id: string, value: unknown) => T | null
): T[] {
  const parsed: T[] = [];
  for (const { id, value } of candidates) {
    const result = schema.safeParse(value);
    if (result.success) {
      parsed.push(result.data);
      continue;
    }
    warnings.push({ table, id, reason: failureReason(result.error.issues) });
    const replacement = onInvalid?.(id, value);
    if (replacement) parsed.push(replacement);
  }
  return parsed;
}

function noEmptyRules<T extends { rules?: unknown }>(row: T): T {
  const { rules, ...rest } = row;
  const empty = typeof rules === "object" && rules !== null && Object.keys(rules).length === 0;
  return (empty ? rest : row) as T;
}

function dateExceptionCandidate(row: DateExceptionRow): unknown {
  const startsOn = toServiceDate(row.startsOn);
  const endsOn = row.endsOn ? toServiceDate(row.endsOn) : null;
  const base = {
    id: row.id,
    kind: row.kind,
    startsOn,
    source: row.source,
    holidayKey: row.holidayKey,
    guestMessage: row.guestMessage,
    staffNote: row.staffNote,
    expiresAt: toIso(row.expiresAt),
    deletedAt: toIso(row.deletedAt),
  };
  if (row.kind === "closed") {
    return { ...base, endsOn: endsOn ?? startsOn };
  }
  if (row.kind === "different_hours") {
    return {
      ...base,
      endsOn: endsOn ?? startsOn,
      services: row.services ?? null,
      pacingCap: row.pacingCap,
      bookingOpensAt: toIso(row.bookingOpensAt),
    };
  }
  return {
    ...base,
    endsOn,
    scheduleId: row.scheduleId,
    bookingOpensAt: toIso(row.bookingOpensAt),
  };
}

function failClosedException(row: DateExceptionRow): DateException {
  const startsOn = toServiceDate(row.startsOn);
  return {
    id: row.id,
    kind: "closed",
    startsOn,
    endsOn: row.endsOn ? toServiceDate(row.endsOn) : startsOn,
    source: "manual",
    guestMessage: row.guestMessage,
    deletedAt: toIso(row.deletedAt),
  };
}

function availabilityBlockCandidate(row: AvailabilityBlockRow): unknown {
  const base = {
    id: row.id,
    targetKind: row.targetKind,
    startsOn: toServiceDate(row.startsOn),
    endsOn: row.endsOn ? toServiceDate(row.endsOn) : null,
    repeatWeekdays: [...row.repeatWeekdays],
    excludedDates: row.excludedDates.map(toServiceDate),
    window: row.window ?? null,
    source: row.source,
    guestMessage: row.guestMessage,
    staffNote: row.staffNote,
    expiresAt: toIso(row.expiresAt),
    deletedAt: toIso(row.deletedAt),
  };
  if (row.targetKind === "service") {
    return { ...base, venueServiceId: row.venueServiceId };
  }
  if (row.targetKind === "channel") {
    const channels = row.channels.length === 0 ? [...ALL_BLOCK_CHANNELS] : row.channels;
    return { ...base, channels };
  }
  if (row.targetKind === "section") {
    return { ...base, sectionId: row.sectionId };
  }
  if (row.targetKind === "table") {
    return { ...base, tableIds: row.tables.map((t) => t.tableId) };
  }
  return base;
}

function failClosedBlock(row: AvailabilityBlockRow): AvailabilityBlock {
  return {
    id: row.id,
    targetKind: "venue",
    startsOn: toServiceDate(row.startsOn),
    endsOn: row.endsOn ? toServiceDate(row.endsOn) : null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    guestMessage: row.guestMessage,
    deletedAt: toIso(row.deletedAt),
  };
}

function sectionMembershipFromBlocks(rows: readonly AvailabilityBlockRow[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const r of rows) {
    if (r.sectionId && r.section) {
      map.set(
        r.sectionId,
        r.section.tables.map((t) => t.id)
      );
    }
  }
  return map;
}

function pickEngineSettings(settings: VenueSettings | null): EngineSettings | null {
  if (!settings) return null;
  const {
    durationRules,
    defaultReservationDuration,
    pacingRules,
    slotIntervalMinutes,
    maxPartySize,
  } = settings;
  return {
    durationRules,
    defaultReservationDuration,
    pacingRules,
    slotIntervalMinutes,
    maxPartySize,
  };
}

/**
 * Parses all five V2 config tables into an `AvailabilityConfigV2WithExpandedBlocks`
 * plus the live section membership map read alongside section blocks.
 */
function parseConfigRowsV2(
  rows: ConfigRowsV2,
  warnings: SnapshotWarning[]
): {
  config: AvailabilityConfigV2WithExpandedBlocks;
  sectionMembership: Map<string, string[]>;
} {
  const membership = sectionMembershipFromBlocks(rows.availabilityBlocks);
  const parsedBlocks = parseRows<AvailabilityBlock>(
    "availability_blocks",
    AvailabilityBlockSchema,
    rows.availabilityBlocks.map((r) => ({ id: r.id, value: availabilityBlockCandidate(r) })),
    warnings,
    (id) => {
      const row = rows.availabilityBlocks.find((r) => r.id === id);
      return row ? failClosedBlock(row) : null;
    }
  );

  const availabilityBlockTables: AvailabilityBlockTable[] = [];
  for (const row of rows.availabilityBlocks) {
    if (row.targetKind !== "table") continue;
    for (const jt of row.tables) {
      availabilityBlockTables.push({ blockId: row.id, tableId: jt.tableId });
    }
  }

  return {
    config: {
      venueServices: parseRows<VenueService>(
        "venue_services",
        VenueServiceSchema,
        rows.venueServices.map((r) => ({
          id: r.id,
          value: { ...r, archivedAt: toIso(r.archivedAt) },
        })),
        warnings
      ),
      weeklySchedules: parseRows<WeeklySchedule>(
        "weekly_schedules",
        WeeklyScheduleSchema,
        rows.weeklySchedules.map((r) => ({
          id: r.id,
          value: { ...r, archivedAt: toIso(r.archivedAt) },
        })),
        warnings
      ),
      weeklyScheduleServices: parseRows<WeeklyScheduleService>(
        "weekly_schedule_services",
        WeeklyScheduleServiceSchema,
        rows.weeklyScheduleServices.map((r) => ({ id: r.id, value: noEmptyRules(r) })),
        warnings
      ),
      dateExceptions: parseRows<DateException>(
        "date_exceptions",
        DateExceptionSchema,
        rows.dateExceptions.map((r) => ({ id: r.id, value: dateExceptionCandidate(r) })),
        warnings,
        (id) => {
          const row = rows.dateExceptions.find((r) => r.id === id);
          return row ? failClosedException(row) : null;
        }
      ),
      availabilityBlocks: expandSectionBlocks(parsedBlocks, membership),
      availabilityBlockTables,
    },
    sectionMembership: membership,
  };
}

/**
 * Reads every live V2 config row for a venue (no date window — used by migration
 * verification and reverse-projection rollback).
 */
export async function readStoredConfigV2(
  db: ConfigRowV2Db,
  venueId: string,
  options: { includeDeleted?: boolean } = {}
): Promise<{
  config: AvailabilityConfigV2WithExpandedBlocks;
  sectionMembership: Map<string, string[]>;
  warnings: SnapshotWarning[];
}> {
  const deletedFilter = options.includeDeleted ? {} : { deletedAt: null };
  const [
    venueServices,
    weeklySchedules,
    weeklyScheduleServices,
    dateExceptions,
    availabilityBlocks,
  ] = await Promise.all([
    db.venueService.findMany({ where: { venueId }, orderBy: { position: "asc" } }),
    db.weeklySchedule.findMany({ where: { venueId } }),
    db.weeklyScheduleService.findMany({ where: { venueId } }),
    db.dateException.findMany({
      where: { venueId, ...deletedFilter },
      orderBy: { createdAt: "asc" },
    }),
    db.availabilityBlock.findMany({
      where: { venueId, ...deletedFilter },
      orderBy: { createdAt: "asc" },
      include: SECTION_BLOCK_INCLUDE,
    }),
  ]);

  const warnings: SnapshotWarning[] = [];
  const { config, sectionMembership } = parseConfigRowsV2(
    { venueServices, weeklySchedules, weeklyScheduleServices, dateExceptions, availabilityBlocks },
    warnings
  );
  return { config, sectionMembership, warnings };
}

/**
 * Loads a venue's V2 availability snapshot for `[fromDate, toDate]` using the
 * folded V2 tables under the venue-scoped Prisma client.
 */
export async function loadAvailabilitySnapshotV2(
  venueId: string,
  fromDate: ServiceDate,
  toDate: ServiceDate,
  now: Date,
  options: LoadSnapshotV2Options = {}
): Promise<LoadedSnapshotV2> {
  const db = options.db ?? prisma;
  const windowStart = new Date(`${addDays(fromDate, -1)}T00:00:00.000Z`);
  const windowEnd = new Date(`${addDays(toDate, 1)}T00:00:00.000Z`);
  const dayWindow = { gte: windowStart, lte: windowEnd };
  const limit = createSnapshotLimiter(SNAPSHOT_QUERY_CONCURRENCY);

  const [
    venue,
    venueServices,
    weeklySchedules,
    weeklyScheduleServices,
    dateExceptions,
    availabilityBlocks,
    tables,
    reservations,
    holds,
    rawCombinations,
  ] = await Promise.all([
    limit(() =>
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
    limit(() => db.venueService.findMany({ where: { venueId }, orderBy: { position: "asc" } })),
    limit(() => db.weeklySchedule.findMany({ where: { venueId } })),
    limit(() => db.weeklyScheduleService.findMany({ where: { venueId } })),
    limit(() =>
      db.dateException.findMany({
        where: {
          venueId,
          deletedAt: null,
          startsOn: { lte: windowEnd },
          OR: [{ endsOn: null }, { endsOn: { gte: windowStart } }],
        },
        orderBy: { createdAt: "asc" },
      })
    ),
    limit(() =>
      db.availabilityBlock.findMany({
        where: {
          venueId,
          deletedAt: null,
          startsOn: { lte: windowEnd },
          OR: [{ endsOn: null }, { endsOn: { gte: windowStart } }],
        },
        orderBy: { createdAt: "asc" },
        include: SECTION_BLOCK_INCLUDE,
      })
    ),
    limit(() =>
      db.table.findMany({
        where: bookableTableWhere(venueId),
        orderBy: [{ priority: "desc" }, { capacity: "asc" }],
        select: {
          id: true,
          name: true,
          capacity: true,
          minCovers: true,
          maxCovers: true,
          isActive: true,
          priority: true,
        },
      })
    ),
    limit(() =>
      db.reservation.findMany({
        where: { venueId, date: dayWindow, status: { notIn: [...NOT_BOOKED_STATUSES] } },
        select: {
          id: true,
          tableId: true,
          startTime: true,
          endTime: true,
          partySize: true,
          combination: { select: { members: { select: { tableId: true } } } },
        },
      })
    ),
    limit(() =>
      db.reservationHold.findMany({
        where: { venueId, date: dayWindow, expiresAt: activeHoldWindow(now) },
        select: {
          id: true,
          tableId: true,
          startTime: true,
          endTime: true,
          partySize: true,
          expiresAt: true,
          combination: { select: { members: { select: { tableId: true } } } },
        },
      })
    ),
    limit(() =>
      db.tableCombination
        ? db.tableCombination.findMany({
            where: { venueId, isActive: true },
            include: { members: { select: { tableId: true }, orderBy: { tableId: "asc" } } },
          })
        : Promise.resolve([])
    ),
  ]);

  if (!venue) throw new VenueNotFoundError(venueId);

  const combinations = rawCombinations.map((c) => ({
    id: c.id,
    name: c.name,
    tableIds: c.members.map((m) => m.tableId),
    minSeats: c.minSeats,
    maxSeats: c.maxSeats,
    isActive: c.isActive,
  }));

  const normalizedReservations = reservations.map((r) => {
    const memberIds = r.combination?.members.map((m) => m.tableId);
    return {
      id: r.id,
      tableId: r.tableId,
      startTime: r.startTime,
      endTime: r.endTime,
      partySize: r.partySize,
      ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
    };
  });

  const normalizedHolds = holds.map((h) => {
    const memberIds = h.combination?.members.map((m) => m.tableId);
    return {
      id: h.id,
      tableId: h.tableId,
      startTime: h.startTime,
      endTime: h.endTime,
      partySize: h.partySize,
      expiresAt: h.expiresAt,
      ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
    };
  });

  const warnings: SnapshotWarning[] = [];
  const { config: rowConfig, sectionMembership } = parseConfigRowsV2(
    { venueServices, weeklySchedules, weeklyScheduleServices, dateExceptions, availabilityBlocks },
    warnings
  );

  const hasDefaultSchedule = rowConfig.weeklySchedules.some((s) => s.isDefault && !s.archivedAt);
  let config = rowConfig;
  let source: "rows" | "legacy" | "none" = "rows";
  let unconfigured = false;

  if (!hasDefaultSchedule) {
    const plan = planVenueMigration(
      {
        operatingHours: venue.operatingHours,
        settings: venue.settings,
        ianaTimezone: venue.ianaTimezone,
      },
      now,
      undefined,
      { lenient: true }
    );
    if (plan.kind === "migrate") {
      for (const day of plan.notes.unreadableDays ?? []) {
        warnings.push({
          table: "venues",
          id: venueId,
          reason: `legacy operatingHours, day closed: ${day}`,
        });
      }
      for (const coercion of plan.notes.coercions ?? []) {
        warnings.push({
          table: "venues",
          id: venueId,
          reason: `legacy hours coerced: ${coercion}`,
        });
      }
      const today = civilDateIn(now, venue.ianaTimezone);
      const folded = foldV1ToV2(plan.config, { today, horizonEnd: addDays(today, 366) }).config;
      config = {
        venueServices: [...folded.venueServices, ...rowConfig.venueServices],
        weeklySchedules: [...folded.weeklySchedules, ...rowConfig.weeklySchedules],
        weeklyScheduleServices: [
          ...folded.weeklyScheduleServices,
          ...rowConfig.weeklyScheduleServices,
        ],
        dateExceptions: [...folded.dateExceptions, ...rowConfig.dateExceptions],
        availabilityBlocks: [
          ...expandSectionBlocks(folded.availabilityBlocks, sectionMembership),
          ...rowConfig.availabilityBlocks,
        ],
        availabilityBlockTables: [
          ...folded.availabilityBlockTables,
          ...rowConfig.availabilityBlockTables,
        ],
      };
      source = "legacy";
    } else if (plan.reason === "no_hours") {
      source = "none";
      unconfigured = true;
    } else {
      const reason = `legacy operatingHours ${plan.reason}${plan.detail ? `: ${plan.detail}` : ""}`;
      warnings.push({ table: "venues", id: venueId, reason });
      source = "none";
    }
  }

  if (options.logger) {
    for (const warning of warnings) {
      options.logger.warn({ venueId, ...warning }, "availability_v2_snapshot_row_invalid");
    }
  }

  const venueSettings = venue.settings as VenueSettings | null;

  return {
    snapshot: {
      timezone: venue.ianaTimezone,
      config,
      sectionMembership,
      tables,
      ...(combinations.length > 0 ? { combinations } : {}),
      reservations: normalizedReservations,
      holds: normalizedHolds,
      settings: pickEngineSettings(venueSettings),
    },
    version: venue.availabilityVersion,
    warnings,
    hasDefaultSchedule,
    source,
    unconfigured,
    venueSettings,
  };
}
