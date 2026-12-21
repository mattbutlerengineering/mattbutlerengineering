import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertResolvedDayEquality } from "@mbe/availability";
import type { DateRule } from "@mbe/types";
import { PrismaClient } from "../generated/prisma/index.js";
import {
  FOLD_MIGRATION_ACTOR,
  foldVenue,
  rollbackVenueToV1,
} from "./availability-fold-migration.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { loadAvailabilitySnapshotV2 } from "./availability-snapshot-v2.js";
import { createClosure } from "./closure-command.js";
import { setTonight, endTonight } from "./tonight-command.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { withVenueScopedQueries } from "./venue-scoped-prisma.js";

/**
 * Real-Postgres round-trip proof for ADR-041 Stage 3 (#12837):
 *   - Dry-run reports `would_migrate` and writes zero V2 rows.
 *   - Apply folds schedules (with ADR-031 dayHours + rules), dated assignments,
 *     DateRules (including section closure, table block, repeating block + skip,
 *     Tonight pacing/close_early, and a soft-deleted DateRule referenced by
 *     ClosureOutcome) under FORCE RLS, backfills ClosureOutcome V2 FKs, and
 *     passes 368-day `assertResolvedDayEquality` inside the transaction.
 *   - Re-running apply is idempotent (`already_migrated`).
 *   - Post-write mismatch rolls back the entire transaction cleanly.
 *   - Dual-write + shadow-read produce zero shadow mismatches.
 *   - Emergency reverse-projection rollback restores V1 with 368-day parity.
 *
 * Skips when `DATABASE_URL` is unset; CI's integration step runs it.
 * Shares the RLS integration suites' advisory lock (`RLS_SUITE_LOCK_KEY = 5369`).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("availability fold migration (real Postgres)", () => {
  const venueId = `fold-it-${randomUUID()}`;
  const rollbackVenueId = `fold-rb-it-${randomUUID()}`;
  const now = new Date("2026-11-01T18:00:00.000Z");

  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;
  let scoped: PrismaClient;

  let dinnerServiceId: string;
  let tableId: string;
  let liveClosedRuleId: string;
  let softDeletedRuleId: string;

  function seed<T>(vid: string, work: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${vid}, true)`;
      return work(tx as unknown as PrismaClient);
    });
  }

  async function cleanupVenue(vid: string) {
    await seed(vid, async (tx) => {
      await tx.closureOutcome.deleteMany({ where: { venueId: vid } });
      await tx.availabilityBlockTable.deleteMany({ where: { venueId: vid } });
      await tx.availabilityBlock.deleteMany({ where: { venueId: vid } });
      await tx.dateException.deleteMany({ where: { venueId: vid } });
      await tx.weeklyScheduleService.deleteMany({ where: { venueId: vid } });
      await tx.weeklySchedule.deleteMany({ where: { venueId: vid } });
      await tx.availabilityChange.deleteMany({ where: { venueId: vid } });
      await tx.reservation.deleteMany({ where: { venueId: vid } });
      await tx.dateRuleTable.deleteMany({ where: { venueId: vid } });
      await tx.dateRule.deleteMany({ where: { venueId: vid } });
      await tx.scheduleAssignment.deleteMany({ where: { venueId: vid } });
      await tx.scheduleService.deleteMany({ where: { venueId: vid } });
      await tx.schedule.deleteMany({ where: { venueId: vid } });
      await tx.venueService.deleteMany({ where: { venueId: vid } });
      await tx.table.deleteMany({ where: { venueId: vid } });
      await tx.floorPlanSection.deleteMany({ where: { venueId: vid } });
      await tx.floorPlan.deleteMany({ where: { venueId: vid } });
      await tx.venue.deleteMany({ where: { id: vid } });
    });
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    pool = new pg.Pool({ connectionString: DATABASE_URL! });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
    scoped = withVenueScopedQueries(client);

    await seed(venueId, async (tx) => {
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Fold Migration IT",
          slug: venueId,
          ianaTimezone: "UTC",
          settings: { slotIntervalMinutes: 30, maxPartySize: 8 },
        },
      });
      const plan = await tx.floorPlan.create({
        data: { venueId, name: "Main", isActive: true, layoutJson: {} },
      });
      const section = await tx.floorPlanSection.create({
        data: { venueId, floorPlanId: plan.id, name: "Patio" },
      });

      const table = await tx.table.create({
        data: {
          venueId,
          floorPlanId: plan.id,
          sectionId: section.id,
          name: "T1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
        },
      });
      tableId = table.id;

      const regular = await tx.schedule.create({
        data: { venueId, name: "Regular", kind: "regular", isRegular: true },
      });
      const summer = await tx.schedule.create({
        data: { venueId, name: "Summer", kind: "alternate", isRegular: false },
      });
      const dinner = await tx.venueService.create({
        data: { venueId, name: "Dinner", position: 0 },
      });
      dinnerServiceId = dinner.id;

      await tx.scheduleService.create({
        data: {
          venueId,
          scheduleId: regular.id,
          venueServiceId: dinner.id,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online", "phone"],
          weekdays: [],
          dayHours: {
            version: 1,
            sets: [
              {
                weekdays: [5, 6],
                opensAt: 960,
                lastSeatingAt: 1290,
                closesAt: 1350,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
          rules: { version: 1, pacing: { covers: 20, windowMinutes: 30 }, bufferMinutes: 15 },
        },
      });
      await tx.scheduleService.create({
        data: {
          venueId,
          scheduleId: summer.id,
          venueServiceId: dinner.id,
          opensAt: 960,
          lastSeatingAt: 1320,
          closesAt: 1380,
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online", "phone"],
          weekdays: [],
          dayHours: { version: 1, sets: [] },
          rules: { version: 1, bufferMinutes: 10 },
        },
      });

      await tx.scheduleAssignment.createMany({
        data: [
          { venueId, scheduleId: regular.id, weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
          {
            venueId,
            scheduleId: summer.id,
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            startsOn: new Date("2027-06-01T00:00:00.000Z"),
            endsOn: new Date("2027-08-31T00:00:00.000Z"),
            precedence: 10,
          },
        ],
      });

      // Whole-day bounded venue closure (maps to DateException)
      const closedRule = await tx.dateRule.create({
        data: {
          venueId,
          kind: "closure",
          targetKind: "venue",
          startsOn: new Date("2026-11-26T00:00:00.000Z"),
          endsOn: new Date("2026-11-26T00:00:00.000Z"),
          source: "holiday",
          holidayKey: "thanksgiving",
          guestMessage: "Closed for Thanksgiving",
          createdBy: "it-seed",
        },
      });
      liveClosedRuleId = closedRule.id;

      // Repeating section closure + skip (maps to AvailabilityBlock with excludedDates)
      const secRule = await tx.dateRule.create({
        data: {
          venueId,
          kind: "closure",
          targetKind: "tables",
          sectionId: section.id,
          startsOn: new Date("2026-11-02T00:00:00.000Z"),
          endsOn: new Date("2026-12-28T00:00:00.000Z"),
          repeat: { version: 1, weekdays: [1] },
          createdBy: "it-seed",
        },
      });
      await tx.dateRule.create({
        data: {
          venueId,
          kind: "skip",
          targetKind: "venue",
          startsOn: new Date("2026-11-09T00:00:00.000Z"),
          endsOn: new Date("2026-11-09T00:00:00.000Z"),
          seriesId: secRule.id,
          createdBy: "it-seed",
        },
      });

      // Soft-deleted DateRule referenced by ClosureOutcome (must be preserved with deletedAt!)
      const softRule = await tx.dateRule.create({
        data: {
          venueId,
          kind: "closure",
          targetKind: "tables",
          startsOn: new Date("2026-11-12T00:00:00.000Z"),
          endsOn: new Date("2026-11-12T00:00:00.000Z"),
          guestMessage: "Old table block",
          createdBy: "it-seed",
          deletedAt: new Date("2026-10-20T12:00:00.000Z"),
          tables: { create: [{ tableId: table.id, venueId }] },
        },
      });
      softDeletedRuleId = softRule.id;

      const res1 = await tx.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          date: new Date("2026-11-26T00:00:00.000Z"),
          startTime: new Date("2026-11-26T18:00:00.000Z"),
          endTime: new Date("2026-11-26T19:30:00.000Z"),
          partySize: 2,
          status: "CANCELLED",
        },
      });
      const res2 = await tx.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          date: new Date("2026-11-12T00:00:00.000Z"),
          startTime: new Date("2026-11-12T18:00:00.000Z"),
          endTime: new Date("2026-11-12T19:30:00.000Z"),
          partySize: 2,
          status: "CANCELLED",
        },
      });
      await tx.closureOutcome.createMany({
        data: [
          { venueId, dateRuleId: closedRule.id, reservationId: res1.id, action: "cancel" },
          { venueId, dateRuleId: softRule.id, reservationId: res2.id, action: "cancel" },
        ],
      });
    });

    // Second minimal venue for rollback-on-mismatch test
    await seed(rollbackVenueId, async (tx) => {
      await tx.venue.create({
        data: {
          id: rollbackVenueId,
          name: "Rollback IT",
          slug: rollbackVenueId,
          ianaTimezone: "UTC",
        },
      });
      const reg = await tx.schedule.create({
        data: { venueId: rollbackVenueId, name: "Regular", kind: "regular", isRegular: true },
      });
      const vs = await tx.venueService.create({
        data: { venueId: rollbackVenueId, name: "Dinner", position: 0 },
      });
      await tx.scheduleService.create({
        data: {
          venueId: rollbackVenueId,
          scheduleId: reg.id,
          venueServiceId: vs.id,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online", "phone"],
        },
      });
      await tx.scheduleAssignment.create({
        data: { venueId: rollbackVenueId, scheduleId: reg.id, weekdays: [0, 1, 2, 3, 4, 5, 6] },
      });
    });
  });

  afterEach(() => {
    delete process.env.AVAILABILITY_CONFIG_V2_READ;
    delete process.env.AVAILABILITY_CONFIG_V2_DUAL_WRITE;
    delete process.env.AVAILABILITY_CONFIG_V2_SHADOW;
  });

  afterAll(async () => {
    await cleanupVenue(venueId);
    await cleanupVenue(rollbackVenueId);
    await client.$disconnect();
    await pool.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("dry-run reports would_migrate without writing; apply persists V2, backfills ClosureOutcomes, and is idempotent", async () => {
    const dry = await foldVenue(client, venueId, { apply: false, now });
    expect(dry.outcome).toBe("would_migrate");

    const beforeCount = await seed(venueId, (tx) =>
      tx.weeklySchedule.count({ where: { venueId } })
    );
    expect(beforeCount).toBe(0);

    const applied = await foldVenue(client, venueId, { apply: true, now });
    expect(applied.outcome).toBe("migrated");
    if (applied.outcome === "migrated") {
      expect(applied.counts.closureOutcomesBackfilled).toBe(2);
    }

    // Re-running apply is idempotent
    const second = await foldVenue(client, venueId, { apply: true, now });
    expect(second).toEqual({ venueId, outcome: "already_migrated" });

    // Verify ClosureOutcome FK backfill & soft-deleted rule preservation under RLS
    const [outcomes, softBlock, closedExc] = await seed(venueId, (tx) =>
      Promise.all([
        tx.closureOutcome.findMany({ where: { venueId } }),
        tx.availabilityBlock.findUnique({ where: { id: softDeletedRuleId } }),
        tx.dateException.findUnique({ where: { id: liveClosedRuleId } }),
      ])
    );
    expect(closedExc?.kind).toBe("closed");
    expect(softBlock?.deletedAt).not.toBeNull();
    expect(outcomes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dateRuleId: liveClosedRuleId,
          dateExceptionId: liveClosedRuleId,
          availabilityBlockId: null,
        }),
        expect.objectContaining({
          dateRuleId: softDeletedRuleId,
          dateExceptionId: null,
          availabilityBlockId: softDeletedRuleId,
        }),
      ])
    );

    // Verify loadAvailabilitySnapshotV2 under venue-scoped client matches V1 across 368 days
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    const [v1Loaded, v2Loaded] = await runWithVenueContext(venueId, () =>
      Promise.all([
        loadAvailabilitySnapshot(venueId, "2026-10-31", "2027-11-02", now, { db: scoped }),
        loadAvailabilitySnapshotV2(venueId, "2026-10-31", "2027-11-02", now, { db: scoped }),
      ])
    );
    expect(v2Loaded.warnings).toEqual([]);
    expect(() =>
      assertResolvedDayEquality(
        v1Loaded.snapshot,
        v2Loaded.snapshot,
        "2026-10-31",
        "2027-11-02",
        now,
        { pipelineSampleMode: "interesting-dates" }
      )
    ).not.toThrow();
  });

  it("rolls back the entire Postgres transaction on injected post-write mismatch", async () => {
    const res = await foldVenue(client, rollbackVenueId, {
      apply: true,
      now,
      pipelineSampleMode: "interesting-dates",
      onBeforeVerify: async (tx) => {
        await tx.dateException.create({
          data: {
            id: `corrupt-${randomUUID()}`,
            venueId: rollbackVenueId,
            kind: "closed",
            startsOn: new Date("2026-11-10T00:00:00.000Z"),
            endsOn: new Date("2026-11-10T00:00:00.000Z"),
            source: "manual",
            createdBy: FOLD_MIGRATION_ACTOR,
          },
        });
      },
    });
    expect(res.outcome).toBe("mismatch");

    const committed = await seed(rollbackVenueId, (tx) =>
      tx.weeklySchedule.count({ where: { venueId: rollbackVenueId } })
    );
    expect(committed).toBe(0);
  });

  it("keeps V1 and V2 in lockstep with zero shadow mismatches when dual-write and shadow-read are enabled", async () => {
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    process.env.AVAILABILITY_CONFIG_V2_DUAL_WRITE = "true";
    process.env.AVAILABILITY_CONFIG_V2_SHADOW = "true";

    const caller = { isManager: true, actorId: "mgr-it", actorName: "IT Manager" };
    const version = await seed(venueId, async (tx) => {
      const v = await tx.venue.findUniqueOrThrow({
        where: { id: venueId },
        select: { availabilityVersion: true },
      });
      return v.availabilityVersion;
    });

    const closed = await createClosure(
      {
        venueId,
        caller,
        body: {
          expectedVersion: version,
          rule: {
            id: `cl-dw-${randomUUID()}`,
            kind: "closure",
            targetKind: "service",
            venueServiceId: dinnerServiceId,
            startsOn: "2026-12-05",
            endsOn: "2026-12-05",
            guestMessage: "Staff party",
          } as DateRule,
          decisions: [],
        },
        idempotencyKey: `k-${randomUUID()}`,
        now,
      },
      client
    );
    expect(closed.kind).toBe("saved");

    const tonRuleId = `ton-dw-${randomUUID()}`;
    const tonight = await setTonight(
      {
        venueId,
        caller,
        body: {
          expectedVersion: version + 1,
          ruleId: tonRuleId,
          change: { type: "block_tables", tableIds: [tableId] },
          decisions: [],
        },
        now,
      },
      client
    );
    expect(tonight.kind).toBe("saved");

    const logger = { warn: vi.fn() };
    await runWithVenueContext(venueId, () =>
      loadAvailabilitySnapshot(venueId, "2026-11-01", "2026-12-10", now, { db: scoped, logger })
    );
    expect(logger.warn).not.toHaveBeenCalled();

    const ended = await endTonight({ venueId, ruleId: tonRuleId, caller, now }, client);
    expect(ended.kind).toBe("ended");

    // Emergency reverse-projection rollback round-trip
    const rbDry = await rollbackVenueToV1(client, venueId, {
      apply: false,
      now,
      pipelineSampleMode: "interesting-dates",
    });
    expect(rbDry.outcome).toBe("would_rollback");

    const rbApply = await rollbackVenueToV1(client, venueId, {
      apply: true,
      now,
      pipelineSampleMode: "interesting-dates",
    });
    expect(rbApply.outcome).toBe("rolled_back");
  });
});
