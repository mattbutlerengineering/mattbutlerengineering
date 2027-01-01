import { readFileSync } from "node:fs";
import { join } from "node:path";
import { UnrecoverableError } from "bullmq";
import { captureHandledError } from "@mbe/sentry/node";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidRecipientError } from "../notifications/provider-rejected-error.js";
import type { PrismaClient } from "../generated/prisma/index.js";
import { JOB_TYPES } from "../jobs/job-types.js";
import {
  computeJobBackoffMs,
  PostgresJobWorker,
  type ScheduledJobRow,
} from "./postgres-job-worker.js";
import { MIGRATIONS_DIR } from "./rls-force-coverage.js";
import { getCurrentVenueId } from "./venue-context-store.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

/**
 * In-memory simulation of Postgres `scheduled_jobs` + `app_claim_scheduled_jobs`
 * implementing `FOR UPDATE SKIP LOCKED` claim semantics, lease expiration, and
 * ADR-026 RLS enforcement on status writes.
 */
function createFakeQueueDb(initial: ScheduledJobRow[]) {
  const rows = initial.map((r) => ({ ...r, payload: structuredClone(r.payload) }));
  const roleChecks: string[] = [];
  const venueContextLog: Array<string | null> = [];
  const claimCalls: Array<{
    workerId: string;
    batchSize: number;
    leaseMs: number;
    now: Date;
  }> = [];

  function simulateClaim(workerId: string, batchSize: number, leaseMs: number, now: Date) {
    claimCalls.push({ workerId, batchSize, leaseMs, now });
    const leaseCutoffMs = now.getTime() - leaseMs;

    // Reap expired leases that already exhausted maxAttempts
    for (const row of rows) {
      if (
        row.status === "PROCESSING" &&
        row.lockedAt !== null &&
        row.lockedAt.getTime() < leaseCutoffMs &&
        row.attempts >= row.maxAttempts
      ) {
        row.status = "FAILED";
        row.lockedAt = null;
        row.lockedBy = null;
        row.lastError = "lease expired after max attempts";
        row.updatedAt = now;
      }
    }

    const candidates = rows
      .filter(
        (row) =>
          (row.status === "PENDING" && row.runAt.getTime() <= now.getTime()) ||
          (row.status === "PROCESSING" &&
            row.lockedAt !== null &&
            row.lockedAt.getTime() < leaseCutoffMs &&
            row.attempts < row.maxAttempts)
      )
      .sort(
        (a, b) =>
          a.runAt.getTime() - b.runAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime()
      )
      .slice(0, batchSize);

    // Atomically lock and return snapshots (SKIP LOCKED guarantees no second poller sees these)
    return candidates.map((row) => {
      row.status = "PROCESSING";
      row.lockedAt = now;
      row.lockedBy = workerId;
      row.attempts += 1;
      row.updatedAt = now;
      return { ...row, payload: structuredClone(row.payload) };
    });
  }

  function makeTx() {
    let activeRole: string | null = null;
    let activeVenueId: string | null = null;

    return {
      $executeRawUnsafe: vi.fn(async (sql: string) => {
        roleChecks.push(sql);
        if (sql.includes('SET LOCAL ROLE "app_reservations"')) {
          activeRole = "app_reservations";
        }
        return 0;
      }),
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("set_config('app.venue_id'")) {
          activeVenueId = String(values[0] ?? "");
          venueContextLog.push(activeVenueId);
        }
        return 1;
      }),
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("app_claim_scheduled_jobs")) {
          if (activeRole !== "app_reservations") {
            throw new Error("expected SET LOCAL ROLE app_reservations before claim");
          }
          const [workerId, batchSize, leaseMs, now] = values as [string, number, number, Date];
          return simulateClaim(workerId, batchSize, leaseMs, now);
        }
        return [];
      }),
      scheduledJob: {
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: {
              id?: string;
              venueId?: string;
              status?: string;
              lockedBy?: string;
            };
            data: Partial<ScheduledJobRow>;
          }) => {
            if (activeRole !== "app_reservations") {
              throw new Error("expected SET LOCAL ROLE app_reservations before update");
            }
            let count = 0;
            for (const row of rows) {
              if (where.id !== undefined && row.id !== where.id) continue;
              if (where.venueId !== undefined && row.venueId !== where.venueId) continue;
              if (where.status !== undefined && row.status !== where.status) continue;
              if (where.lockedBy !== undefined && row.lockedBy !== where.lockedBy) continue;
              // Simulate RLS: only rows matching activeVenueId are visible when activeVenueId is set;
              // when activeVenueId is null (fail-closed path), log that no RLS bypass occurred.
              if (activeVenueId !== null && row.venueId !== activeVenueId) continue;
              Object.assign(row, data);
              count += 1;
            }
            return { count };
          }
        ),
      },
    };
  }

  const prisma = {
    $transaction: vi.fn(async <T>(fn: (tx: ReturnType<typeof makeTx>) => Promise<T>) =>
      fn(makeTx())
    ),
  } as unknown as PrismaClient;

  return { prisma, rows, roleChecks, venueContextLog, claimCalls };
}

function makeRow(overrides: Partial<ScheduledJobRow> = {}): ScheduledJobRow {
  const base = new Date("2026-12-25T12:00:00.000Z");
  return {
    id: "row-1",
    venueId: "venue-a",
    jobType: JOB_TYPES.BOOKING_REMINDER,
    jobKey: "booking-reminder_res-1",
    payload: { reservationId: "res-1", venueId: "venue-a" },
    runAt: base,
    lockedAt: null,
    lockedBy: null,
    attempts: 0,
    maxAttempts: 3,
    status: "PENDING",
    lastError: null,
    createdAt: base,
    updatedAt: base,
    ...overrides,
  };
}

describe("computeJobBackoffMs", () => {
  it("computes exponential backoff using jobType default delay and respects cap", () => {
    expect(computeJobBackoffMs(1, JOB_TYPES.BOOKING_REMINDER)).toBe(1_000);
    expect(computeJobBackoffMs(2, JOB_TYPES.BOOKING_REMINDER)).toBe(2_000);
    expect(computeJobBackoffMs(3, JOB_TYPES.BOOKING_REMINDER)).toBe(4_000);

    expect(computeJobBackoffMs(1, JOB_TYPES.CLOSURE_REFUND)).toBe(5_000);
    expect(computeJobBackoffMs(2, JOB_TYPES.CLOSURE_REFUND)).toBe(10_000);
    expect(computeJobBackoffMs(3, JOB_TYPES.CLOSURE_REFUND)).toBe(20_000);

    expect(computeJobBackoffMs(10, JOB_TYPES.CLOSURE_REFUND, { maxBackoffMs: 60_000 })).toBe(
      60_000
    );
  });
});

describe("PostgresJobWorker", () => {
  const baseTime = new Date("2026-12-25T12:00:00.000Z");

  it("claims due jobs as app_reservations, wraps handlers in runWithVenueContext, and marks COMPLETED", async () => {
    const db = createFakeQueueDb([makeRow()]);
    let observedVenue: string | null = null;
    const handler = vi.fn(async () => {
      observedVenue = getCurrentVenueId();
    });

    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      workerId: "worker-1",
      now: () => baseTime,
    });

    expect(getCurrentVenueId()).toBeNull();
    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 1, retried: 0, failed: 0 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(observedVenue).toBe("venue-a");
    expect(getCurrentVenueId()).toBeNull();
    expect(db.rows[0]).toMatchObject({
      status: "COMPLETED",
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      attempts: 1,
    });
    expect(db.roleChecks).toContain('SET LOCAL ROLE "app_reservations"');
  });

  it("skips future jobs whose runAt is after now", async () => {
    const db = createFakeQueueDb([makeRow({ runAt: new Date("2026-12-25T12:05:00.000Z") })]);
    const handler = vi.fn();
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 0, completed: 0, retried: 0, failed: 0 });
    expect(handler).not.toHaveBeenCalled();
  });

  it("recovers expired leases and completes the job", async () => {
    const staleLock = new Date("2026-12-25T11:58:00.000Z"); // 120s old > 60s lease
    const db = createFakeQueueDb([
      makeRow({
        status: "PROCESSING",
        lockedAt: staleLock,
        lockedBy: "crashed-worker",
        attempts: 1,
        maxAttempts: 3,
      }),
    ]);
    const handler = vi.fn(async () => {});
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      workerId: "recovery-worker",
      leaseMs: 60_000,
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 1, retried: 0, failed: 0 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(db.rows[0]).toMatchObject({ status: "COMPLETED", attempts: 2, lockedBy: null });
  });

  it("reaps expired leases that exhausted maxAttempts directly to FAILED without running handler", async () => {
    const staleLock = new Date("2026-12-25T11:58:00.000Z");
    const db = createFakeQueueDb([
      makeRow({
        status: "PROCESSING",
        lockedAt: staleLock,
        lockedBy: "crashed-worker",
        attempts: 3,
        maxAttempts: 3,
      }),
    ]);
    const handler = vi.fn();
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      leaseMs: 60_000,
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 0, completed: 0, retried: 0, failed: 0 });
    expect(handler).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({
      status: "FAILED",
      lastError: "lease expired after max attempts",
      lockedBy: null,
      lockedAt: null,
    });
  });

  it("retries transient failures with exponential backoff and marks FAILED at maxAttempts", async () => {
    let clock = new Date("2026-12-25T12:00:00.000Z");
    const db = createFakeQueueDb([makeRow({ maxAttempts: 3 })]);
    const seenFinalFlags: boolean[] = [];
    const handler = vi.fn(async (_payload, ctx) => {
      seenFinalFlags.push(ctx.isFinalAttempt);
      throw new Error("transient network error");
    });

    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      workerId: "worker-1",
      baseBackoffMs: 1_000,
      now: () => clock,
    });

    // Attempt 1 → retry after 1s
    expect(await worker.pollOnce()).toEqual({ claimed: 1, completed: 0, retried: 1, failed: 0 });
    expect(db.rows[0]).toMatchObject({
      status: "PENDING",
      attempts: 1,
      runAt: new Date("2026-12-25T12:00:01.000Z"),
      lastError: "transient network error",
    });

    // Attempt 2 → retry after 2s
    clock = new Date("2026-12-25T12:00:01.000Z");
    expect(await worker.pollOnce()).toEqual({ claimed: 1, completed: 0, retried: 1, failed: 0 });
    expect(db.rows[0]).toMatchObject({
      status: "PENDING",
      attempts: 2,
      runAt: new Date("2026-12-25T12:00:03.000Z"),
    });

    // Attempt 3 → FAILED
    clock = new Date("2026-12-25T12:00:03.000Z");
    expect(await worker.pollOnce()).toEqual({ claimed: 1, completed: 0, retried: 0, failed: 1 });
    expect(db.rows[0]).toMatchObject({
      status: "FAILED",
      attempts: 3,
      lockedAt: null,
      lockedBy: null,
      lastError: "transient network error",
    });
    expect(seenFinalFlags).toEqual([false, false, true]);
  });

  it("marks FAILED immediately with zero retries when handler throws UnrecoverableError", async () => {
    const db = createFakeQueueDb([makeRow({ maxAttempts: 5 })]);
    const handler = vi.fn(async () => {
      throw new UnrecoverableError("recipient permanently bounced");
    });
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 0, retried: 0, failed: 1 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(db.rows[0]).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lockedAt: null,
      lockedBy: null,
      lastError: "recipient permanently bounced",
    });
  });

  describe("error reporting", () => {
    beforeEach(() => vi.mocked(captureHandledError).mockClear());

    const workerThrowing = (error: Error, maxAttempts: number) =>
      new PostgresJobWorker({
        prisma: createFakeQueueDb([makeRow({ maxAttempts })]).prisma,
        handlers: {
          [JOB_TYPES.BOOKING_REMINDER]: async () => {
            throw error;
          },
        },
        now: () => baseTime,
      });

    it("reports a job that gives up, with its job type", async () => {
      const error = new Error("provider down");
      await workerThrowing(error, 1).pollOnce();
      expect(captureHandledError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "scheduled job gave up: Error" }),
        { jobType: JOB_TYPES.BOOKING_REMINDER }
      );
    });

    it("keeps the provider's message, and any guest number in it, out of the report", async () => {
      const error = Object.assign(new Error("Unable to reach +15551234567"), { code: 30006 });
      await workerThrowing(error, 1).pollOnce();

      const reported = vi.mocked(captureHandledError).mock.calls[0]?.[0] as Error;
      expect(reported.message).toBe("scheduled job gave up: Error (30006)");
      expect(reported.stack).not.toContain("+15551234567");
    });

    it.each([
      ["a failure that will be retried", new Error("transient"), 3],
      ["a refused guest address", new InvalidRecipientError("bounced"), 1],
      [
        "a refused guest address the handler made unrecoverable",
        Object.assign(new UnrecoverableError("bounced"), {
          cause: new InvalidRecipientError("bounced"),
        }),
        3,
      ],
      ["a refused guest number", Object.assign(new Error("bad number"), { code: 21211 }), 1],
    ])("does not report %s", async (_label, error, maxAttempts) => {
      await workerThrowing(error, maxAttempts).pollOnce();
      expect(captureHandledError).not.toHaveBeenCalled();
    });
  });

  it("marks unknown or unhandled job types FAILED immediately with zero retries", async () => {
    const db = createFakeQueueDb([makeRow({ jobType: "nonexistent-job", maxAttempts: 3 })]);
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: {},
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 0, retried: 0, failed: 1 });
    expect(db.rows[0]?.status).toBe("FAILED");
    expect(db.rows[0]?.attempts).toBe(1);
  });

  it("fails closed on missing venueId without calling handler or bypassing RLS context", async () => {
    const db = createFakeQueueDb([
      makeRow({ venueId: "   ", payload: { reservationId: "res-1" } }),
    ]);
    const handler = vi.fn();
    const logger = { error: vi.fn() };
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      logger,
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 0, retried: 0, failed: 1 });
    expect(handler).not.toHaveBeenCalled();
    expect(db.venueContextLog).toEqual([]);
    expect(db.rows[0]).toMatchObject({
      status: "FAILED",
      lastError: "missing venueId",
      lockedBy: null,
      lockedAt: null,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("fails closed when payload.venueId mismatches job.venueId", async () => {
    const db = createFakeQueueDb([
      makeRow({
        venueId: "venue-a",
        payload: { reservationId: "res-1", venueId: "venue-b" },
      }),
    ]);
    const handler = vi.fn();
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      now: () => baseTime,
    });

    const result = await worker.pollOnce();

    expect(result).toEqual({ claimed: 1, completed: 0, retried: 0, failed: 1 });
    expect(handler).not.toHaveBeenCalled();
    expect(db.rows[0]).toMatchObject({
      status: "FAILED",
      lastError: "payload venueId does not match job venueId",
    });
  });

  it("persists payload patches via ctx.updateData for retries", async () => {
    let clock = new Date("2026-12-25T12:00:00.000Z");
    const db = createFakeQueueDb([makeRow()]);
    const seenDelivered: Array<string[] | undefined> = [];
    const handler = vi.fn(async (payload, ctx) => {
      seenDelivered.push(payload.deliveredChannels);
      if (!payload.deliveredChannels) {
        await ctx.updateData({ deliveredChannels: ["email"] });
        throw new Error("sms down");
      }
    });
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      baseBackoffMs: 1_000,
      now: () => clock,
    });

    expect(await worker.pollOnce()).toEqual({ claimed: 1, completed: 0, retried: 1, failed: 0 });
    clock = new Date("2026-12-25T12:00:01.000Z");
    expect(await worker.pollOnce()).toEqual({ claimed: 1, completed: 1, retried: 0, failed: 0 });
    expect(seenDelivered).toEqual([undefined, ["email"]]);
  });

  it("executes each row exactly once across concurrent pollers", async () => {
    const db = createFakeQueueDb([
      makeRow({ id: "r1", jobKey: "k1", venueId: "venue-a" }),
      makeRow({ id: "r2", jobKey: "k2", venueId: "venue-b" }),
      makeRow({ id: "r3", jobKey: "k3", venueId: "venue-a" }),
      makeRow({ id: "r4", jobKey: "k4", venueId: "venue-c" }),
    ]);
    const executedIds: string[] = [];
    let releaseFirstWave!: () => void;
    const firstWaveReady = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });
    const handler = vi.fn(async (payload) => {
      executedIds.push(payload.reservationId);
      if (executedIds.length >= 2) {
        releaseFirstWave();
      }
      await firstWaveReady;
    });
    // Tag reservationId uniquely per row
    db.rows.forEach((row) => {
      row.payload = { reservationId: row.id, venueId: row.venueId };
    });

    const workerA = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      workerId: "worker-a",
      batchSize: 2,
      now: () => baseTime,
    });
    const workerB = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      workerId: "worker-b",
      batchSize: 2,
      now: () => baseTime,
    });

    const [resA, resB] = await Promise.all([workerA.pollOnce(), workerB.pollOnce()]);

    expect(resA.completed + resB.completed).toBe(4);
    expect(executedIds.sort()).toEqual(["r1", "r2", "r3", "r4"]);
    expect(db.rows.every((r) => r.status === "COMPLETED")).toBe(true);
  });

  describe("a batch that outlasts its lease", () => {
    const twoReminders = () => [
      makeRow({ id: "row-1", jobKey: "job-1" }),
      makeRow({
        id: "row-2",
        jobKey: "job-2",
        payload: { reservationId: "res-2", venueId: "venue-a" },
      }),
    ];

    it("does not run a job again that another worker took while it waited its turn", async () => {
      const db = createFakeQueueDb(twoReminders());
      let clock = baseTime;
      const sent: string[] = [];
      const workerWith = (workerId: string, handler: (payload: unknown) => Promise<void>) =>
        new PostgresJobWorker({
          prisma: db.prisma,
          handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
          workerId,
          leaseMs: 60_000,
          now: () => clock,
        });
      const record = (payload: unknown) =>
        sent.push((payload as { reservationId: string }).reservationId);
      const next = workerWith("next-deploy", async (payload) => {
        record(payload);
      });
      const slow = workerWith("last-deploy", async (payload) => {
        record(payload);
        if (sent.length > 1) return;
        // The first message takes longer than the lease; meanwhile the new server polls.
        clock = new Date(baseTime.getTime() + 61_000);
        db.rows[0]!.lockedAt = clock;
        await next.pollOnce();
      });

      const result = await slow.pollOnce();

      expect(sent).toEqual(["res-1", "res-2"]);
      expect(result).toEqual({ claimed: 2, completed: 1, retried: 0, failed: 0 });
      expect(db.rows[1]).toMatchObject({ status: "COMPLETED", attempts: 2 });
    });

    it("starts each job on a fresh lease", async () => {
      const db = createFakeQueueDb(twoReminders());
      let clock = baseTime;
      const leases: (Date | null)[] = [];
      const worker = new PostgresJobWorker({
        prisma: db.prisma,
        handlers: {
          [JOB_TYPES.BOOKING_REMINDER]: async () => {
            leases.push(db.rows[leases.length]!.lockedAt);
            clock = new Date(clock.getTime() + 40_000);
          },
        },
        workerId: "worker-1",
        leaseMs: 60_000,
        now: () => clock,
      });

      await worker.pollOnce();

      expect(leases).toEqual([baseTime, new Date(baseTime.getTime() + 40_000)]);
    });
  });

  it("fences completion writes by lockedBy so a stale worker cannot clobber a reclaimed job", async () => {
    const db = createFakeQueueDb([makeRow()]);
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: {
        [JOB_TYPES.BOOKING_REMINDER]: async () => {
          // Simulate lease expiring and another worker reclaiming the row mid-flight
          db.rows[0]!.lockedBy = "new-owner";
          db.rows[0]!.status = "PROCESSING";
        },
      },
      workerId: "stale-worker",
      now: () => baseTime,
    });

    await worker.pollOnce();

    expect(db.rows[0]?.lockedBy).toBe("new-owner");
    expect(db.rows[0]?.status).toBe("PROCESSING");
  });

  it("start() and stop() poll and shut down cleanly", async () => {
    const db = createFakeQueueDb([makeRow()]);
    let markRan!: () => void;
    const ran = new Promise<void>((resolve) => {
      markRan = resolve;
    });
    const handler = vi.fn(async () => {
      markRan();
    });
    const worker = new PostgresJobWorker({
      prisma: db.prisma,
      handlers: { [JOB_TYPES.BOOKING_REMINDER]: handler },
      pollIntervalMs: 50,
      now: () => baseTime,
    });

    worker.start();
    await ran;
    await worker.stop();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(db.rows[0]?.status).toBe("COMPLETED");
  });

  it("ships an additive migration with FORCE RLS, SKIP LOCKED, plpgsql SECURITY DEFINER, and no DELETE grant", () => {
    const sql = readFileSync(
      join(MIGRATIONS_DIR, "20261225000000_add_scheduled_jobs", "migration.sql"),
      "utf8"
    );

    expect(sql).toContain('ALTER TABLE "scheduled_jobs" ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE "scheduled_jobs" FORCE ROW LEVEL SECURITY');
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("LANGUAGE plpgsql");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("pg_catalog.pg_has_role");
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION app_claim_scheduled_jobs");
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION app_cancel_scheduled_job");
    expect(sql).toContain(
      'GRANT SELECT, INSERT, UPDATE ON TABLE "scheduled_jobs" TO app_reservations'
    );
    expect(sql).toContain("RESET lock_timeout");
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    const sqlNoComments = sql.replace(/--[^\n]*/g, "");
    expect(sqlNoComments).not.toMatch(/GRANT[^;]*DELETE[^;]*TO app_reservations/i);
  });
});
