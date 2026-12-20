import { randomUUID } from "node:crypto";
import { addDays, foldV1ToV2 } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfig,
  DateException,
  VenueService,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";
import type { ConfigDiffV2, ConfigTableV2 } from "./availability-config-plan-v2.js";
import type { ConfigRowV2Db } from "./availability-snapshot-v2.js";

/**
 * Prisma reads and writes for the five ADR-041 V2 tables:
 * `venue_services`, `weekly_schedules`, `weekly_schedule_services`,
 * `date_exceptions`, `availability_blocks`, and `availability_block_tables`.
 *
 * The caller owns the transaction and the venue's RLS context.
 */

export type ConfigRowV2WriteDb = ConfigRowV2Db & Pick<PrismaClient, "availabilityBlockTable">;

const toDbDate = (serviceDate: string): Date => new Date(`${serviceDate}T00:00:00.000Z`);
const toDbDateOrNull = (d: string | null | undefined): Date | null => (d ? toDbDate(d) : null);
const toInstantOrNull = (iso: string | null | undefined): Date | null =>
  iso ? new Date(iso) : null;
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;
const jsonOrNull = (value: unknown) => (value == null ? Prisma.DbNull : json(value));

const venueServiceData = (s: VenueService) => ({
  name: s.name,
  position: s.position,
  archivedAt: toInstantOrNull(s.archivedAt),
});

const weeklyScheduleData = (s: WeeklySchedule) => ({
  name: s.name,
  isDefault: s.isDefault,
  archivedAt: toInstantOrNull(s.archivedAt),
});

const weeklyScheduleServiceData = (s: WeeklyScheduleService) => ({
  weeklyScheduleId: s.weeklyScheduleId,
  venueServiceId: s.venueServiceId,
  weekday: s.weekday,
  opensAt: s.opensAt,
  lastSeatingAt: s.lastSeatingAt,
  closesAt: s.closesAt,
  seating: json(s.seating),
  bookingTypes: [...s.bookingTypes],
  rules: json(s.rules ?? {}),
});

const dateExceptionData = (e: DateException) => ({
  kind: e.kind,
  startsOn: toDbDate(e.startsOn),
  endsOn: e.kind === "use_schedule" ? toDbDateOrNull(e.endsOn) : toDbDate(e.endsOn),
  scheduleId: e.kind === "use_schedule" ? e.scheduleId : null,
  services: e.kind === "different_hours" ? jsonOrNull(e.services) : Prisma.DbNull,
  pacingCap: e.kind === "different_hours" ? (e.pacingCap ?? null) : null,
  bookingOpensAt:
    e.kind === "different_hours" || e.kind === "use_schedule"
      ? toInstantOrNull(e.bookingOpensAt)
      : null,
  source: e.source ?? "manual",
  holidayKey: e.holidayKey ?? null,
  guestMessage: e.guestMessage ?? null,
  staffNote: e.staffNote ?? null,
  expiresAt: toInstantOrNull(e.expiresAt),
});

const availabilityBlockData = (b: AvailabilityBlock) => ({
  targetKind: b.targetKind,
  venueServiceId: b.targetKind === "service" ? b.venueServiceId : null,
  channels: b.targetKind === "channel" ? [...b.channels] : [],
  sectionId: b.targetKind === "section" ? b.sectionId : null,
  startsOn: toDbDate(b.startsOn),
  endsOn: toDbDateOrNull(b.endsOn),
  repeatWeekdays: [...(b.repeatWeekdays ?? [])],
  excludedDates: (b.excludedDates ?? []).map(toDbDate),
  window: jsonOrNull(b.window),
  source: b.source ?? "manual",
  guestMessage: b.guestMessage ?? null,
  staffNote: b.staffNote ?? null,
  expiresAt: toInstantOrNull(b.expiresAt),
});

async function writeBlockTables(
  db: ConfigRowV2WriteDb,
  venueId: string,
  block: AvailabilityBlock
): Promise<void> {
  // Section blocks never keep join rows: live membership is read on demand (ADR-032 / ADR-041).
  if (block.targetKind !== "table" || block.tableIds.length === 0) return;
  const uniqueIds = [...new Set(block.tableIds)];
  await db.availabilityBlockTable.createMany({
    data: uniqueIds.map((tableId) => ({ blockId: block.id, tableId, venueId })),
  });
}

export class ConfigRowConflictV2 extends Error {
  constructor(
    readonly table: ConfigTableV2,
    readonly id: string,
    readonly onId: boolean
  ) {
    super(`${table} ${id}: unique constraint`);
    this.name = "ConfigRowConflictV2";
  }
}

function uniqueViolation(error: unknown): { onId: boolean } | null {
  if (typeof error !== "object" || error === null) return null;
  if ((error as { code?: unknown }).code !== "P2002") return null;
  const meta = JSON.stringify((error as { meta?: unknown }).meta ?? {});
  return { onId: /"id"|_pkey/.test(meta) };
}

async function guarded(table: ConfigTableV2, id: string, write: () => Promise<unknown>) {
  try {
    await write();
  } catch (error) {
    const violation = uniqueViolation(error);
    if (violation) throw new ConfigRowConflictV2(table, id, violation.onId);
    throw error;
  }
}

async function writeCreatesV2(
  db: ConfigRowV2WriteDb,
  venueId: string,
  create: ConfigDiffV2["create"],
  actorId: string,
  reviveExceptions: ReadonlySet<string>,
  reviveBlocks: ReadonlySet<string>
): Promise<void> {
  for (const s of create.weeklySchedules) {
    await guarded("weeklySchedules", s.id, () =>
      db.weeklySchedule.create({ data: { id: s.id, venueId, ...weeklyScheduleData(s) } })
    );
  }
  for (const s of create.venueServices) {
    await guarded("venueServices", s.id, () =>
      db.venueService.create({ data: { id: s.id, venueId, ...venueServiceData(s) } })
    );
  }
  for (const s of create.weeklyScheduleServices) {
    await guarded("weeklyScheduleServices", s.id, () =>
      db.weeklyScheduleService.create({
        data: { id: s.id, venueId, ...weeklyScheduleServiceData(s) },
      })
    );
  }
  for (const e of create.dateExceptions) {
    if (reviveExceptions.has(e.id)) {
      await db.dateException.update({
        where: { id: e.id },
        data: { ...dateExceptionData(e), deletedAt: null },
      });
    } else {
      await guarded("dateExceptions", e.id, () =>
        db.dateException.create({
          data: { id: e.id, venueId, createdBy: actorId, ...dateExceptionData(e) },
        })
      );
    }
  }
  for (const b of create.availabilityBlocks) {
    if (reviveBlocks.has(b.id)) {
      await db.availabilityBlock.update({
        where: { id: b.id },
        data: { ...availabilityBlockData(b), deletedAt: null },
      });
      await db.availabilityBlockTable.deleteMany({ where: { venueId, blockId: b.id } });
    } else {
      await guarded("availabilityBlocks", b.id, () =>
        db.availabilityBlock.create({
          data: { id: b.id, venueId, createdBy: actorId, ...availabilityBlockData(b) },
        })
      );
    }
    await writeBlockTables(db, venueId, b);
  }
}

/**
 * Applies a V2 config diff inside the caller's transaction:
 * 1. Demotions on `weeklySchedules` first (clears one-default partial unique index before promotions/creates).
 * 2. Updates on `venueServices`.
 * 3. Deletes on `weeklyScheduleServices`, soft-deletes on `dateExceptions` and `availabilityBlocks`.
 * 4. Creates/revivals across all 5 V2 tables + join rows.
 * 5. Remaining updates on `weeklyScheduleServices`, `dateExceptions`, `availabilityBlocks` + join rows.
 */
export async function writeConfigDiffV2(
  db: ConfigRowV2WriteDb,
  venueId: string,
  diff: ConfigDiffV2,
  context: {
    actorId: string;
    now: Date;
    reviveExceptions?: ReadonlySet<string>;
    reviveBlocks?: ReadonlySet<string>;
  }
): Promise<void> {
  const { create, update, remove } = diff;
  const demotionsFirst = [...update.weeklySchedules].sort(
    (a, b) => Number(a.isDefault) - Number(b.isDefault)
  );
  for (const s of demotionsFirst) {
    await guarded("weeklySchedules", s.id, () =>
      db.weeklySchedule.update({ where: { id: s.id }, data: weeklyScheduleData(s) })
    );
  }
  for (const s of update.venueServices) {
    await db.venueService.update({ where: { id: s.id }, data: venueServiceData(s) });
  }

  const inVenue = (ids: string[]) => ({ venueId, id: { in: ids } });
  if (remove.weeklyScheduleServices.length > 0) {
    await db.weeklyScheduleService.deleteMany({ where: inVenue(remove.weeklyScheduleServices) });
  }
  if (remove.dateExceptions.length > 0) {
    await db.dateException.updateMany({
      where: inVenue(remove.dateExceptions),
      data: { deletedAt: context.now },
    });
  }
  if (remove.availabilityBlocks.length > 0) {
    await db.availabilityBlock.updateMany({
      where: inVenue(remove.availabilityBlocks),
      data: { deletedAt: context.now },
    });
  }

  await writeCreatesV2(
    db,
    venueId,
    create,
    context.actorId,
    context.reviveExceptions ?? new Set(),
    context.reviveBlocks ?? new Set()
  );

  for (const s of update.weeklyScheduleServices) {
    await guarded("weeklyScheduleServices", s.id, () =>
      db.weeklyScheduleService.update({ where: { id: s.id }, data: weeklyScheduleServiceData(s) })
    );
  }
  for (const e of update.dateExceptions) {
    await db.dateException.update({ where: { id: e.id }, data: dateExceptionData(e) });
  }
  for (const b of update.availabilityBlocks) {
    await db.availabilityBlock.update({ where: { id: b.id }, data: availabilityBlockData(b) });
    await db.availabilityBlockTable.deleteMany({ where: { venueId, blockId: b.id } });
    await writeBlockTables(db, venueId, b);
  }
}

/**
 * Seeds a brand-new venue's V2 availability tables (`venue_services`,
 * `weekly_schedules`, `weekly_schedule_services`) from a legacy migration plan.
 * Used by `prisma/seed.ts` and `services/demo-venue.ts` (ADR-041 Stage 4).
 */
export async function writeInitialV2Config(
  db: ConfigRowV2WriteDb,
  venueId: string,
  v1Config: AvailabilityConfig,
  now: Date = new Date()
): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  const folded = foldV1ToV2(v1Config, {
    today,
    horizonEnd: addDays(today, 366),
    newId: (prefix) => `${prefix}_${randomUUID()}`,
    nowIso: now.toISOString(),
  }).config;
  await writeConfigDiffV2(
    db,
    venueId,
    {
      create: {
        venueServices: folded.venueServices,
        weeklySchedules: folded.weeklySchedules,
        weeklyScheduleServices: folded.weeklyScheduleServices,
        dateExceptions: folded.dateExceptions,
        availabilityBlocks: folded.availabilityBlocks,
      },
      update: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
      },
      remove: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
      },
    },
    { actorId: "system:seed", now }
  );
}
