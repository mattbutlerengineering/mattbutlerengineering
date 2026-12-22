import { randomUUID } from "node:crypto";
import {
  buildLegacyConfig,
  normalizeLegacyHours,
  projectLegacyOperatingHoursV2,
  type LegacyMigrationNotes,
  type LegacyOperatingHours,
  type LegacyShape,
} from "@mbe/availability";
import type { AvailabilityConfigV2, VenueSettings } from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import { writeInitialV2Config, type ConfigRowV2WriteDb } from "./availability-config-rows-v2.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/**
 * Legacy `Venue.operatingHours` -> V2 availability rows (ADR-041).
 * `planVenueMigration` is the pure decision; `migrateVenue` applies it for one venue.
 *
 * Safety: additive only, idempotent (a venue with a default weekly schedule is skipped),
 * one transaction per venue inside that venue's RLS context, and a venue whose hours
 * cannot be read is left alone.
 */

export interface VenueForMigration {
  operatingHours: unknown;
  settings: unknown;
  ianaTimezone: string;
}

export type VenueMigrationPlan =
  | {
      kind: "migrate";
      shape: LegacyShape;
      config: AvailabilityConfigV2;
      notes: LegacyMigrationNotes;
      /** The legacy column derived from the rows; the seed writes it, the backfill does not. */
      projection: LegacyOperatingHours;
    }
  | { kind: "unrecognised"; reason: string; detail: string };

const civilDateFormatters = new Map<string, Intl.DateTimeFormat>();

function civilDateFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = civilDateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    civilDateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Today's civil date in a time zone, "YYYY-MM-DD". */
export function civilDateIn(now: Date, timeZone: string): string {
  return civilDateFormatterFor(timeZone).format(now);
}

/**
 * `lenient` is for the live listing fallback only: an unreadable or implausible
 * day is closed and listed in `notes.unreadableDays` instead of failing the venue.
 */
export function planVenueMigration(
  venue: VenueForMigration,
  now: Date,
  newId: () => string = randomUUID,
  options: { lenient?: boolean } = {}
): VenueMigrationPlan {
  const lenient = options.lenient ?? false;
  const normalised = normalizeLegacyHours(venue.operatingHours, { lenient });
  if (!normalised.ok) {
    const detail = "detail" in normalised ? normalised.detail : "";
    return { kind: "unrecognised", reason: normalised.reason, detail };
  }
  const settings = (venue.settings ?? {}) as VenueSettings;
  const built = buildLegacyConfig({
    hours: normalised.hours,
    slotIntervalMinutes: settings.slotIntervalMinutes,
    lastSeatingBuffer: settings.lastSeatingBuffer,
    today: civilDateIn(now, venue.ianaTimezone),
    newId,
    lenient,
  });
  if (!built.ok) return { kind: "unrecognised", reason: built.reason, detail: built.detail };
  const unreadableDays = [
    ...(normalised.unreadableDays ?? []),
    ...(built.notes.unreadableDays ?? []),
  ];
  const coercions = [...(normalised.coercions ?? []), ...(built.notes.coercions ?? [])];
  const notes = {
    ...built.notes,
    ...(unreadableDays.length > 0 ? { unreadableDays } : {}),
    ...(coercions.length > 0 ? { coercions } : {}),
  };
  return {
    kind: "migrate",
    shape: normalised.shape,
    config: built.config,
    notes,
    projection: projectLegacyOperatingHoursV2(built.config),
  };
}

interface MigrationSummary {
  shape: LegacyShape;
  notes: LegacyMigrationNotes;
  rows: number;
}

export type VenueMigrationOutcome =
  | ({ venueId: string; outcome: "migrated"; operatingHours: unknown } & MigrationSummary)
  | ({ venueId: string; outcome: "would_migrate"; operatingHours: unknown } & MigrationSummary)
  | { venueId: string; outcome: "already_migrated"; operatingHours: unknown }
  | {
      venueId: string;
      outcome: "unrecognised";
      reason: string;
      detail: string;
      operatingHours: unknown;
    }
  | { venueId: string; outcome: "not_found" };

export type AvailabilityRowWriter = ConfigRowV2WriteDb;

const countRows = (c: AvailabilityConfigV2): number =>
  c.weeklySchedules.length +
  c.venueServices.length +
  c.weeklyScheduleServices.length +
  c.dateExceptions.length +
  c.availabilityBlocks.length;

/**
 * Migrates one venue in its own transaction, inside the venue's RLS context.
 * With `apply: false` it plans and reports (`would_migrate`) without writing.
 */
export async function migrateVenue(
  prisma: PrismaClient,
  venueId: string,
  options: { apply: boolean; now?: Date }
): Promise<VenueMigrationOutcome> {
  const now = options.now ?? new Date();
  return inVenueTransaction(prisma, venueId, async (tx) => {
    const venue = await tx.venue.findUnique({
      where: { id: venueId },
      select: { operatingHours: true, settings: true, ianaTimezone: true },
    });
    if (!venue) return { venueId, outcome: "not_found" as const };

    const { operatingHours } = venue;

    const existing = await tx.weeklySchedule.count({
      where: { venueId, isDefault: true, archivedAt: null },
    });
    if (existing > 0) return { venueId, outcome: "already_migrated" as const, operatingHours };

    const plan = planVenueMigration(venue, now);
    if (plan.kind === "unrecognised") {
      return {
        venueId,
        outcome: "unrecognised" as const,
        reason: plan.reason,
        detail: plan.detail,
        operatingHours,
      };
    }
    const summary = {
      venueId,
      operatingHours,
      shape: plan.shape,
      notes: plan.notes,
      rows: countRows(plan.config),
    };
    if (!options.apply) return { ...summary, outcome: "would_migrate" as const };

    await writeInitialV2Config(tx, venueId, plan.config, now);
    return { ...summary, outcome: "migrated" as const };
  });
}
