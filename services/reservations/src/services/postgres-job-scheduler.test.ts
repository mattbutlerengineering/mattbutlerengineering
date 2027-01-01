import { describe, expect, it, vi } from "vitest";
import type { PrismaClient, ScheduledJobStatus } from "../generated/prisma/index.js";
import { JOB_TYPES } from "../jobs/job-types.js";
import type { NotifierScheduler } from "./notifier-runtime.js";
import { PostgresJobScheduler } from "./postgres-job-scheduler.js";
import { runWithVenueContext } from "./venue-context-store.js";

interface StoredJob {
  id: string;
  venueId: string;
  jobType: string;
  jobKey: string;
  payload: unknown;
  runAt: Date;
  lockedAt: Date | null;
  lockedBy: string | null;
  attempts: number;
  maxAttempts: number;
  status: ScheduledJobStatus;
  cancelledForMove: boolean;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function createFakePrisma(initial: StoredJob[] = []) {
  const rows = new Map<string, StoredJob>(initial.map((r) => [r.jobKey, { ...r }]));
  const rawCalls: { sql: string; values: unknown[] }[] = [];
  const unsafeCalls: string[] = [];
  const venueContexts: (string | null)[] = [];
  let seq = 0;

  function makeTx() {
    let activeRole: string | null = null;
    let activeVenueId: string | null = null;

    const tx = {
      $executeRawUnsafe: vi.fn(async (sql: string) => {
        unsafeCalls.push(sql);
        if (sql.includes('SET LOCAL ROLE "app_reservations"')) {
          activeRole = "app_reservations";
        }
        return 0;
      }),
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        rawCalls.push({ sql, values });
        if (sql.includes("set_config('app.venue_id'")) {
          activeVenueId = String(values[0] ?? "");
          venueContexts.push(activeVenueId);
        }
        return 1;
      }),
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        rawCalls.push({ sql, values });
        if (sql.includes("app_cancel_scheduled_job")) {
          if (activeRole !== "app_reservations") {
            throw new Error(
              "expected SET LOCAL ROLE app_reservations before app_cancel_scheduled_job"
            );
          }
          const jobKey = String(values[0]);
          const row = rows.get(jobKey);
          if (!row) {
            return [{ cancelled: false }];
          }
          if (row.status === "PENDING") {
            row.status = "CANCELLED";
            row.cancelledForMove = false;
            row.lockedAt = null;
            row.lockedBy = null;
            row.updatedAt = new Date();
            return [{ cancelled: true }];
          }
          if (row.status === "CANCELLED" && row.cancelledForMove) {
            row.cancelledForMove = false;
            row.updatedAt = new Date();
          }
          return [{ cancelled: false }];
        }
        return [];
      }),
      scheduledJob: {
        createMany: vi.fn(
          async ({
            data,
            skipDuplicates,
          }: {
            data: Array<{
              venueId: string;
              jobType: string;
              jobKey: string;
              payload: unknown;
              runAt: Date;
              maxAttempts: number;
              status: ScheduledJobStatus;
              cancelledForMove?: boolean;
              attempts: number;
            }>;
            skipDuplicates?: boolean;
          }) => {
            if (activeRole !== "app_reservations") {
              throw new Error("expected SET LOCAL ROLE app_reservations");
            }
            let count = 0;
            for (const item of data) {
              // Enforce RLS WITH CHECK simulation
              if (activeVenueId !== item.venueId) {
                throw new Error(
                  `RLS WITH CHECK violation: active=${String(activeVenueId)} row=${item.venueId}`
                );
              }
              if (rows.has(item.jobKey)) {
                if (skipDuplicates) continue;
                throw new Error(`Unique constraint failed on job_key: ${item.jobKey}`);
              }
              seq += 1;
              const now = new Date();
              rows.set(item.jobKey, {
                id: `job_${seq}`,
                venueId: item.venueId,
                jobType: item.jobType,
                jobKey: item.jobKey,
                payload: structuredClone(item.payload),
                runAt: item.runAt,
                lockedAt: null,
                lockedBy: null,
                attempts: item.attempts,
                maxAttempts: item.maxAttempts,
                status: item.status,
                cancelledForMove: item.cancelledForMove ?? false,
                lastError: null,
                createdAt: now,
                updatedAt: now,
              });
              count += 1;
            }
            return { count };
          }
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: {
              jobKey?: string;
              venueId?: string;
              status?: ScheduledJobStatus | { in: ScheduledJobStatus[] };
              cancelledForMove?: boolean;
              OR?: Array<{ status?: ScheduledJobStatus; cancelledForMove?: boolean }>;
            };
            data: Partial<StoredJob>;
          }) => {
            if (activeRole !== "app_reservations") {
              throw new Error("expected SET LOCAL ROLE app_reservations");
            }
            const matchesClause = (
              row: StoredJob,
              clause: {
                status?: ScheduledJobStatus | { in: ScheduledJobStatus[] };
                cancelledForMove?: boolean;
              }
            ) => {
              if (clause.status !== undefined) {
                if (typeof clause.status === "string") {
                  if (row.status !== clause.status) return false;
                } else if (!clause.status.in.includes(row.status)) {
                  return false;
                }
              }
              if (
                clause.cancelledForMove !== undefined &&
                row.cancelledForMove !== clause.cancelledForMove
              ) {
                return false;
              }
              return true;
            };
            let count = 0;
            for (const row of rows.values()) {
              // Simulate RLS USING filter
              if (row.venueId !== activeVenueId) continue;
              if (where.jobKey !== undefined && row.jobKey !== where.jobKey) continue;
              if (where.venueId !== undefined && row.venueId !== where.venueId) continue;
              if (!matchesClause(row, where)) continue;
              if (where.OR && !where.OR.some((clause) => matchesClause(row, clause))) continue;
              Object.assign(row, data);
              count += 1;
            }
            return { count };
          }
        ),
      },
    };
    return tx;
  }

  const prisma = {
    $transaction: vi.fn(async <T>(fn: (tx: ReturnType<typeof makeTx>) => Promise<T>) =>
      fn(makeTx())
    ),
  } as unknown as PrismaClient;

  return { prisma, rows, rawCalls, unsafeCalls, venueContexts };
}

function makeJob(overrides: Partial<StoredJob> = {}): StoredJob {
  const now = new Date("2026-12-25T12:00:00.000Z");
  return {
    id: "job_existing",
    venueId: "venue-a",
    jobType: JOB_TYPES.BOOKING_REMINDER,
    jobKey: "booking-reminder_res-1",
    payload: { reservationId: "res-1", venueId: "venue-a" },
    runAt: now,
    lockedAt: null,
    lockedBy: null,
    attempts: 0,
    maxAttempts: 3,
    status: "PENDING",
    cancelledForMove: false,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("PostgresJobScheduler", () => {
  const fixedNow = new Date("2026-12-25T12:00:00.000Z");

  it("satisfies the NotifierScheduler interface", () => {
    const fake = createFakePrisma();
    const scheduler: NotifierScheduler = new PostgresJobScheduler({
      prisma: fake.prisma,
      now: () => fixedNow,
    });
    expect(typeof scheduler.schedule).toBe("function");
    expect(typeof scheduler.cancel).toBe("function");
    expect(typeof scheduler.requeue).toBe("function");
  });

  it("schedules a job inside venue context with computed runAt and jobType maxAttempts", async () => {
    const fake = createFakePrisma();
    const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

    const key = await scheduler.schedule(
      JOB_TYPES.CLOSURE_REFUND,
      { outcomeId: "out-1", venueId: "venue-a" },
      15_000,
      "closure-refund_out-1"
    );

    expect(key).toBe("closure-refund_out-1");
    expect(fake.rows.size).toBe(1);
    expect(fake.rows.get(key)).toMatchObject({
      venueId: "venue-a",
      jobType: JOB_TYPES.CLOSURE_REFUND,
      jobKey: "closure-refund_out-1",
      payload: { outcomeId: "out-1", venueId: "venue-a" },
      runAt: new Date("2026-12-25T12:00:15.000Z"),
      status: "PENDING",
      attempts: 0,
      maxAttempts: 8,
    });
    expect(fake.unsafeCalls).toContain('SET LOCAL ROLE "app_reservations"');
    expect(fake.venueContexts).toEqual(["venue-a"]);
  });

  it("generates a unique jobKey when jobId is omitted and clamps negative delayMs to 0", async () => {
    const fake = createFakePrisma();
    const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

    const k1 = await scheduler.schedule(
      JOB_TYPES.BOOKING_REMINDER,
      { reservationId: "res-1", venueId: "venue-a" },
      -5_000
    );
    const k2 = await scheduler.schedule(
      JOB_TYPES.BOOKING_REMINDER,
      { reservationId: "res-2", venueId: "venue-a" },
      0
    );

    expect(k1).not.toBe(k2);
    expect(k1).toMatch(/^booking-reminder_/);
    expect(k1).not.toContain(":");
    expect(fake.rows.get(k1)?.runAt).toEqual(fixedNow);
  });

  it("is idempotent on duplicate jobKey — keeps a single row untouched", async () => {
    const fake = createFakePrisma();
    const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

    const first = await scheduler.schedule(
      JOB_TYPES.BOOKING_REMINDER,
      { reservationId: "res-1", venueId: "venue-a" },
      10_000,
      "dup-key"
    );
    const second = await scheduler.schedule(
      JOB_TYPES.BOOKING_REMINDER,
      { reservationId: "res-2", venueId: "venue-a" },
      99_000,
      "dup-key"
    );

    expect(first).toBe("dup-key");
    expect(second).toBe("dup-key");
    expect(fake.rows.size).toBe(1);
    expect(fake.rows.get("dup-key")?.payload).toEqual({
      reservationId: "res-1",
      venueId: "venue-a",
    });
    expect(fake.rows.get("dup-key")?.runAt).toEqual(new Date("2026-12-25T12:00:10.000Z"));
  });

  it("rejects scheduling without a valid venueId", async () => {
    const fake = createFakePrisma();
    const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

    await expect(
      scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "w-1" }, 1_000, "w_1")
    ).rejects.toThrow(/venueId/);
    await expect(
      scheduler.schedule(
        JOB_TYPES.BOOKING_REMINDER,
        { reservationId: "r-1", venueId: "   " },
        1_000,
        "r_1"
      )
    ).rejects.toThrow(/venueId/);
    expect(fake.rows.size).toBe(0);
  });

  describe("cancel", () => {
    it("transitions a PENDING job to CANCELLED inside venue context and returns true", async () => {
      const fake = createFakePrisma([makeJob({ jobKey: "k-pending", status: "PENDING" })]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const cancelled = await runWithVenueContext("venue-a", () => scheduler.cancel("k-pending"));

      expect(cancelled).toBe(true);
      expect(fake.rows.get("k-pending")?.status).toBe("CANCELLED");
      expect(fake.rows.get("k-pending")?.lockedAt).toBeNull();
      expect(fake.rows.get("k-pending")?.lockedBy).toBeNull();
    });

    it("leaves a COMPLETED job untouched and returns false", async () => {
      const fake = createFakePrisma([
        makeJob({ jobKey: "k-done", status: "COMPLETED", attempts: 1 }),
      ]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const cancelledInVenue = await runWithVenueContext("venue-a", () =>
        scheduler.cancel("k-done")
      );
      const cancelledGlobal = await scheduler.cancel("k-done");

      expect(cancelledInVenue).toBe(false);
      expect(cancelledGlobal).toBe(false);
      expect(fake.rows.get("k-done")?.status).toBe("COMPLETED");
      expect(fake.rows.get("k-done")?.attempts).toBe(1);
    });

    it.each(["PROCESSING", "FAILED", "CANCELLED"] as const)(
      "leaves a %s job untouched and returns false",
      async (status) => {
        const fake = createFakePrisma([makeJob({ jobKey: `k-${status}`, status })]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        const cancelled = await runWithVenueContext("venue-a", () =>
          scheduler.cancel(`k-${status}`)
        );

        expect(cancelled).toBe(false);
        expect(fake.rows.get(`k-${status}`)?.status).toBe(status);
      }
    );

    it("does not allow cancelling another venue's job when venue context is set", async () => {
      const fake = createFakePrisma([
        makeJob({ jobKey: "k-venue-a", venueId: "venue-a", status: "PENDING" }),
      ]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const cancelled = await runWithVenueContext("venue-b", () => scheduler.cancel("k-venue-a"));

      expect(cancelled).toBe(false);
      expect(fake.rows.get("k-venue-a")?.status).toBe("PENDING");
    });

    it("uses SECURITY DEFINER app_cancel_scheduled_job when called without venue context", async () => {
      const fake = createFakePrisma([makeJob({ jobKey: "k-global", status: "PENDING" })]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const cancelled = await scheduler.cancel("k-global");

      expect(cancelled).toBe(true);
      expect(fake.rows.get("k-global")?.status).toBe("CANCELLED");
      expect(fake.rawCalls.some((c) => c.sql.includes("app_cancel_scheduled_job"))).toBe(true);
    });

    it("returns false for blank or unknown jobKey", async () => {
      const fake = createFakePrisma();
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      expect(await scheduler.cancel("")).toBe(false);
      expect(await scheduler.cancel("missing")).toBe(false);
    });
  });

  describe("schedule after cancel (#13932)", () => {
    const key = "booking-reminder_res-1";
    const cancelledRow = () =>
      makeJob({
        jobKey: key,
        status: "CANCELLED",
        attempts: 2,
        lastError: "boom",
        lockedAt: new Date("2026-12-25T11:00:00.000Z"),
        lockedBy: "worker-1",
      });
    const movedPayload = { reservationId: "res-1-moved", venueId: "venue-a" };

    it.each([
      ["inside", <T>(fn: () => Promise<T>) => runWithVenueContext("venue-a", fn)],
      ["outside", <T>(fn: () => Promise<T>) => fn()],
    ])("schedules the job again when cancelled %s a venue context", async (_label, within) => {
      const fake = createFakePrisma([makeJob({ jobKey: key })]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      expect(await within(() => scheduler.cancel(key))).toBe(true);
      await scheduler.schedule(JOB_TYPES.BOOKING_REMINDER, movedPayload, 60_000, key);

      expect(fake.rows.size).toBe(1);
      expect(fake.rows.get(key)).toMatchObject({
        status: "PENDING",
        payload: movedPayload,
        runAt: new Date("2026-12-25T12:01:00.000Z"),
      });
    });

    it("resets attempts, lock and error on the revived row", async () => {
      const fake = createFakePrisma([cancelledRow()]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      await scheduler.schedule(JOB_TYPES.BOOKING_REMINDER, movedPayload, 60_000, key);

      expect(fake.rows.get(key)).toMatchObject({
        status: "PENDING",
        attempts: 0,
        lastError: null,
        lockedAt: null,
        lockedBy: null,
      });
      expect(fake.venueContexts).toEqual(["venue-a"]);
    });

    it.each(["PENDING", "PROCESSING", "COMPLETED", "FAILED"] as const)(
      "leaves a %s job untouched",
      async (status) => {
        const existing = makeJob({ jobKey: key, status, attempts: 1 });
        const fake = createFakePrisma([existing]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        await scheduler.schedule(JOB_TYPES.BOOKING_REMINDER, movedPayload, 60_000, key);

        expect(fake.rows.get(key)).toEqual(existing);
      }
    );

    it.each(["COMPLETED", "FAILED", "CANCELLED"] as const)(
      "runs a %s job again at the new time when asked to",
      async (status) => {
        const fake = createFakePrisma([makeJob({ jobKey: key, status, attempts: 1 })]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        await scheduler.schedule(JOB_TYPES.BOOKING_REMINDER, movedPayload, 60_000, key, {
          rerun: true,
        });

        expect(fake.rows.get(key)).toMatchObject({
          status: "PENDING",
          attempts: 0,
          runAt: new Date(fixedNow.getTime() + 60_000),
        });
      }
    );

    it("does not revive another venue's cancelled job", async () => {
      const existing = cancelledRow();
      const fake = createFakePrisma([existing]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      await scheduler.schedule(
        JOB_TYPES.BOOKING_REMINDER,
        { reservationId: "res-1", venueId: "venue-b" },
        60_000,
        key
      );

      expect(fake.rows.get(key)).toEqual(existing);
    });
  });

  describe("requeue", () => {
    it("inserts a missing job and returns 'added'", async () => {
      const fake = createFakePrisma();
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const result = await scheduler.requeue(
        JOB_TYPES.CLOSURE_NOTICE,
        { outcomeId: "out-1", venueId: "venue-a" },
        "closure-notice_out-1"
      );

      expect(result).toBe("added");
      expect(fake.rows.get("closure-notice_out-1")).toMatchObject({
        status: "PENDING",
        attempts: 0,
        runAt: fixedNow,
      });
    });

    it.each(["FAILED", "COMPLETED", "CANCELLED"] as const)(
      "resets a %s job back to PENDING and returns 'requeued'",
      async (status) => {
        const fake = createFakePrisma([
          makeJob({
            jobKey: "k-term",
            status,
            attempts: 3,
            lastError: "boom",
            lockedAt: new Date("2026-12-25T11:00:00.000Z"),
            lockedBy: "worker-1",
          }),
        ]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        const result = await scheduler.requeue(
          JOB_TYPES.BOOKING_REMINDER,
          { reservationId: "res-new", venueId: "venue-a" },
          "k-term"
        );

        expect(result).toBe("requeued");
        expect(fake.rows.get("k-term")).toMatchObject({
          status: "PENDING",
          attempts: 0,
          lastError: null,
          lockedAt: null,
          lockedBy: null,
          runAt: fixedNow,
          payload: { reservationId: "res-new", venueId: "venue-a" },
        });
      }
    );

    it.each(["PENDING", "PROCESSING"] as const)(
      "leaves a %s job untouched and returns 'live'",
      async (status) => {
        const fake = createFakePrisma([
          makeJob({
            jobKey: "k-live",
            status,
            attempts: status === "PROCESSING" ? 1 : 0,
          }),
        ]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        const result = await scheduler.requeue(
          JOB_TYPES.BOOKING_REMINDER,
          { reservationId: "res-other", venueId: "venue-a" },
          "k-live"
        );

        expect(result).toBe("live");
        expect(fake.rows.get("k-live")?.status).toBe(status);
        expect(fake.rows.get("k-live")?.payload).toEqual({
          reservationId: "res-1",
          venueId: "venue-a",
        });
      }
    );
  });

  describe("durable move-cancel markers and replaceIfPresent (#15242)", () => {
    const key = "booking-reminder_res-1";
    const payload = { reservationId: "res-1", venueId: "venue-a" };

    it("leaves a pending reminder alone without a venue or with a conflicting venue", async () => {
      const fake = createFakePrisma([makeJob({ jobKey: key, status: "PENDING" })]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });
      expect(await scheduler.cancel(key, { forMove: true })).toBe(false);
      expect(await scheduler.cancel(key, { forMove: true, venueId: "venue-b" })).toBe(false);
      expect(
        await runWithVenueContext("venue-b", () =>
          scheduler.cancel(key, { forMove: true, venueId: "venue-a" })
        )
      ).toBe(false);
      expect(fake.rows.get(key)?.status).toBe("PENDING");
    });

    it.each([
      ["inside", <T>(fn: () => Promise<T>) => runWithVenueContext("venue-a", fn)],
      ["outside", <T>(fn: () => Promise<T>) => fn()],
    ])(
      "cancel({ forMove: true }) marks a PENDING row cancelledForMove (%s venue context) and replaceIfPresent restores it",
      async (_label, within) => {
        const fake = createFakePrisma([makeJob({ jobKey: key, status: "PENDING" })]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        expect(
          await within(() => scheduler.cancel(key, { forMove: true, venueId: payload.venueId }))
        ).toBe(true);
        expect(fake.rows.get(key)).toMatchObject({
          status: "CANCELLED",
          cancelledForMove: true,
        });

        // Repeated move close-in preserves the durable marker.
        expect(
          await within(() => scheduler.cancel(key, { forMove: true, venueId: payload.venueId }))
        ).toBe(false);
        expect(fake.rows.get(key)).toMatchObject({
          status: "CANCELLED",
          cancelledForMove: true,
        });

        // Move back out restores the reminder and clears the marker.
        expect(
          await scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 72_000, key)
        ).toBe(true);
        expect(fake.rows.get(key)).toMatchObject({
          status: "PENDING",
          cancelledForMove: false,
          runAt: new Date(fixedNow.getTime() + 72_000),
          attempts: 0,
        });
      }
    );

    it.each([
      ["inside", <T>(fn: () => Promise<T>) => runWithVenueContext("venue-a", fn)],
      ["outside", <T>(fn: () => Promise<T>) => fn()],
    ])(
      "permanent cancel clears a prior move-cancel marker (%s venue context) so replaceIfPresent will not restore it",
      async (_label, within) => {
        const fake = createFakePrisma([
          makeJob({ jobKey: key, status: "CANCELLED", cancelledForMove: true }),
        ]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        expect(await within(() => scheduler.cancel(key))).toBe(false);
        expect(fake.rows.get(key)).toMatchObject({
          status: "CANCELLED",
          cancelledForMove: false,
        });

        expect(
          await scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 72_000, key)
        ).toBe(false);
        expect(fake.rows.get(key)?.status).toBe("CANCELLED");
      }
    );

    it.each(["COMPLETED", "PROCESSING", "FAILED"] as const)(
      "cancel({ forMove: true }) and replaceIfPresent leave a %s row untouched",
      async (status) => {
        const existing = makeJob({ jobKey: key, status, attempts: 1 });
        const fake = createFakePrisma([existing]);
        const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

        expect(
          await runWithVenueContext("venue-a", () => scheduler.cancel(key, { forMove: true }))
        ).toBe(false);
        expect(
          await scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 72_000, key)
        ).toBe(false);
        expect(fake.rows.get(key)).toEqual(existing);
      }
    );

    it("replaceIfPresent returns false and inserts nothing when the booking never had a reminder", async () => {
      const fake = createFakePrisma();
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      expect(
        await scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 72_000, key)
      ).toBe(false);
      expect(fake.rows.size).toBe(0);
    });

    it("replaceIfPresent atomically updates a PENDING row and handles concurrent moves cleanly", async () => {
      const fake = createFakePrisma([makeJob({ jobKey: key, status: "PENDING" })]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      const [r1, r2] = await Promise.all([
        scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 72_000, key),
        scheduler.replaceIfPresent(JOB_TYPES.BOOKING_REMINDER, payload, 96_000, key),
      ]);

      expect(r1).toBe(true);
      expect(r2).toBe(true);
      expect(fake.rows.get(key)).toMatchObject({
        status: "PENDING",
        cancelledForMove: false,
        runAt: new Date(fixedNow.getTime() + 96_000),
      });
    });

    it("replaceIfPresent enforces venue isolation and will not restore another venue's marker", async () => {
      const existing = makeJob({
        jobKey: key,
        venueId: "venue-a",
        status: "CANCELLED",
        cancelledForMove: true,
      });
      const fake = createFakePrisma([existing]);
      const scheduler = new PostgresJobScheduler({ prisma: fake.prisma, now: () => fixedNow });

      expect(
        await scheduler.replaceIfPresent(
          JOB_TYPES.BOOKING_REMINDER,
          { reservationId: "res-1", venueId: "venue-b" },
          72_000,
          key
        )
      ).toBe(false);
      expect(fake.rows.get(key)).toEqual(existing);
    });
  });
});
