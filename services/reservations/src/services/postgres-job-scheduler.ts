import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, ScheduledJobStatus } from "../generated/prisma/index.js";
import { jobOptionsFor } from "../jobs/job-types.js";
import type { JobPayloadMap, JobType } from "../jobs/job-types.js";
import type { CancelOptions, JobScheduler, ScheduleOptions } from "../jobs/scheduler.js";
import { assumeAppRole } from "./assume-app-role.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { getCurrentVenueId } from "./venue-context-store.js";

type NotifierScheduler = Pick<
  JobScheduler,
  "schedule" | "cancel" | "requeue" | "replaceIfPresent"
>;

export interface PostgresJobSchedulerConfig {
  prisma: PrismaClient;
  /** Injectable clock for deterministic scheduling tests. */
  now?: () => Date;
}

function resolvePayloadVenueId(payload: unknown): string {
  const raw =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).venueId
      : undefined;
  const venueId = typeof raw === "string" ? raw.trim() : "";
  if (!venueId) {
    throw new Error("Cannot schedule job without a non-empty payload.venueId");
  }
  return venueId;
}

/**
 * Postgres-backed implementation of {@link NotifierScheduler} storing durable
 * jobs in `scheduled_jobs` (#13680).
 *
 * - `schedule()` is idempotent on `jobKey` via `createMany(..., skipDuplicates: true)`,
 *   which compiles to `INSERT ... ON CONFLICT DO NOTHING` — duplicate keys leave
 *   a live, `COMPLETED` or `FAILED` row untouched and keep a single row persisted.
 *   A `CANCELLED` row is revived as `PENDING` with the new payload and `runAt`, so
 *   cancel-then-schedule on one id works (#13932). With `rerun`, so is a finished row.
 * - `cancel()` only transitions `PENDING` rows to `CANCELLED`, leaving
 *   `PROCESSING`, `COMPLETED`, `FAILED`, and already-`CANCELLED` rows untouched
 *   and returning `false` (matching BullMQ `queue.remove()` semantics).
 * - `requeue()` inserts if absent (`"added"`), resets terminal rows
 *   (`FAILED`/`COMPLETED`/`CANCELLED`) back to `PENDING` (`"requeued"`), or
 *   leaves `PENDING`/`PROCESSING` rows alone (`"live"`).
 *
 * Venue-scoped operations run inside `inVenueTransaction(prisma, venueId, ...)`.
 * When `cancel()` is invoked outside any venue context, it assumes
 * `app_reservations` and delegates to the `SECURITY DEFINER`
 * `app_cancel_scheduled_job()` function so ADR-026 `FORCE ROW LEVEL SECURITY`
 * holds without bypassing RLS.
 */
export class PostgresJobScheduler implements NotifierScheduler {
  private readonly prisma: PrismaClient;
  private readonly now: () => Date;

  constructor(config: PostgresJobSchedulerConfig) {
    this.prisma = config.prisma;
    this.now = config.now ?? (() => new Date());
  }

  async schedule<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    delayMs: number,
    jobId?: string,
    options?: ScheduleOptions
  ): Promise<string> {
    const jobKey = jobId !== undefined ? jobId : `${jobType}_${randomUUID()}`;
    const runAt = new Date(this.now().getTime() + Math.max(0, delayMs));

    await this.insertOrRevive(jobType, payload, jobKey, runAt, [
      "CANCELLED",
      ...(options?.rerun ? (["COMPLETED", "FAILED"] as const) : []),
    ]);

    return jobKey;
  }

  async cancel(jobId: string, options?: CancelOptions): Promise<boolean> {
    const forMove = options?.forMove === true;
    const venueId = getCurrentVenueId();
    if (!venueId) {
      return this.cancelWithoutVenueContext(jobId, forMove);
    }
    const now = this.now();
    return inVenueTransaction(this.prisma, venueId, async (tx) => {
      const result = await tx.scheduledJob.updateMany({
        where: {
          jobKey: jobId,
          venueId,
          status: "PENDING",
        },
        data: {
          status: "CANCELLED",
          cancelledForMove: forMove,
          lockedAt: null,
          lockedBy: null,
          updatedAt: now,
        },
      });
      if (result.count > 0) {
        return true;
      }
      if (!forMove) {
        // Permanent cancellation clears any leftover move-cancel marker so a
        // later move can never revive a cancelled booking's reminder (#15242).
        await tx.scheduledJob.updateMany({
          where: {
            jobKey: jobId,
            venueId,
            status: "CANCELLED",
            cancelledForMove: true,
          },
          data: {
            cancelledForMove: false,
            updatedAt: now,
          },
        });
      }
      return false;
    });
  }

  async replaceIfPresent<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    delayMs: number,
    jobId: string
  ): Promise<boolean> {
    const venueId = resolvePayloadVenueId(payload);
    const runAt = new Date(this.now().getTime() + Math.max(0, delayMs));
    const now = this.now();

    return inVenueTransaction(this.prisma, venueId, async (tx) => {
      const updated = await tx.scheduledJob.updateMany({
        where: {
          jobKey: jobId,
          venueId,
          OR: [{ status: "PENDING" }, { status: "CANCELLED", cancelledForMove: true }],
        },
        data: {
          jobType,
          payload: payload as unknown as Prisma.InputJsonValue,
          runAt,
          maxAttempts: jobOptionsFor(jobType).attempts,
          status: "PENDING",
          cancelledForMove: false,
          attempts: 0,
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          updatedAt: now,
        },
      });
      return updated.count > 0;
    });
  }

  async requeue<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    jobId: string
  ): Promise<"added" | "requeued" | "live"> {
    return this.insertOrRevive(jobType, payload, jobId, this.now(), [
      "FAILED",
      "COMPLETED",
      "CANCELLED",
    ]);
  }

  /**
   * Inserts the job, or resets the existing row to `PENDING` when its status is
   * in `revivable`; any other existing row is left untouched (`"live"`).
   */
  private insertOrRevive<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    jobKey: string,
    runAt: Date,
    revivable: ScheduledJobStatus[]
  ): Promise<"added" | "requeued" | "live"> {
    const venueId = resolvePayloadVenueId(payload);
    const fields = {
      jobType,
      payload: payload as unknown as Prisma.InputJsonValue,
      runAt,
      maxAttempts: jobOptionsFor(jobType).attempts,
      status: "PENDING" as const,
      cancelledForMove: false,
      attempts: 0,
    };

    return inVenueTransaction(this.prisma, venueId, async (tx) => {
      const created = await tx.scheduledJob.createMany({
        data: [{ venueId, jobKey, ...fields }],
        skipDuplicates: true,
      });
      if (created.count === 1) {
        return "added";
      }

      const updated = await tx.scheduledJob.updateMany({
        where: {
          jobKey,
          venueId,
          status: { in: revivable },
        },
        data: {
          ...fields,
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          updatedAt: this.now(),
        },
      });
      return updated.count === 1 ? "requeued" : "live";
    });
  }

  private async cancelWithoutVenueContext(jobKey: string, forMove: boolean): Promise<boolean> {
    if (!jobKey || jobKey.trim() === "") return false;
    return this.prisma.$transaction(async (tx) => {
      await assumeAppRole(tx);
      const rows = forMove
        ? await tx.$queryRaw<{ cancelled: boolean }[]>`
            SELECT app_cancel_scheduled_job_for_move(${jobKey}) AS cancelled
          `
        : await tx.$queryRaw<{ cancelled: boolean }[]>`
            SELECT app_cancel_scheduled_job(${jobKey}) AS cancelled
          `;
      return rows[0]?.cancelled === true;
    });
  }
}
