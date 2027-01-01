import { randomUUID } from "node:crypto";
import { captureHandledError } from "@mbe/sentry/node";
import { UnrecoverableError } from "bullmq";
import type { Prisma, PrismaClient, ScheduledJobStatus } from "../generated/prisma/index.js";
import { dispatchJob } from "../jobs/dispatch-job.js";
import { jobOptionsFor } from "../jobs/job-types.js";
import type { JobHandlerMap, JobType } from "../jobs/job-types.js";
import { InvalidRecipientError } from "../notifications/provider-rejected-error.js";
import { assumeAppRole } from "./assume-app-role.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { runWithVenueContext } from "./venue-context-store.js";

const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;
const MAX_ERROR_LENGTH = 500;

export interface ScheduledJobRow {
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
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PostgresJobWorkerLogger {
  info?(details: object, msg: string): void;
  warn?(details: object, msg: string): void;
  error(details: object, msg: string): void;
}

export interface PostgresJobWorkerConfig {
  prisma: PrismaClient;
  handlers: JobHandlerMap;
  workerId?: string;
  pollIntervalMs?: number;
  batchSize?: number;
  leaseMs?: number;
  /** Override base exponential backoff delay (defaults to `jobOptionsFor(jobType).backoff.delay`). */
  baseBackoffMs?: number;
  /** Maximum exponential backoff delay in ms (default 5 minutes). */
  maxBackoffMs?: number;
  logger?: PostgresJobWorkerLogger;
  /** Injectable clock for deterministic lease/backoff tests. */
  now?: () => Date;
}

export interface PollResult {
  claimed: number;
  completed: number;
  retried: number;
  failed: number;
}

function formatError(err: unknown): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown job error";
  return message.trim().slice(0, MAX_ERROR_LENGTH) || "Unknown job error";
}

function extractPayloadVenueId(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const raw = (payload as Record<string, unknown>).venueId;
  return typeof raw === "string" ? raw : undefined;
}

/** Twilio's codes for a number it will never deliver to. */
const REFUSED_NUMBER_CODES: ReadonlySet<unknown> = new Set([21211, 21614]);

/** A guest address the provider refuses is data, not a defect (as in transitions/run.ts). */
function isRefusedRecipient(error: unknown): boolean {
  if (error instanceof InvalidRecipientError) return true;
  if (!(error instanceof Error)) return false;
  return (
    error.cause instanceof InvalidRecipientError ||
    REFUSED_NUMBER_CODES.has((error as { code?: unknown }).code)
  );
}

/** Name and code only: a provider's message can quote the guest's number or address. */
function describeWithoutMessage(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const { code } = error as { code?: unknown };
  return /^\w{1,40}$/.test(String(code ?? "")) ? `${error.name} (${String(code)})` : error.name;
}

/** `error`'s stack frames under a message of our own. */
function reportable(summary: string, error?: unknown): Error {
  const report = new Error(`scheduled job gave up: ${summary}`);
  const frames =
    error instanceof Error ? error.stack?.split("\n").filter((line) => /^\s+at /.test(line)) : [];
  if (frames?.length) report.stack = [`Error: ${report.message}`, ...frames].join("\n");
  return report;
}

/**
 * Computes exponential backoff delay for a failed 1-indexed attempt.
 * Attempt 1 → base, attempt 2 → base * 2, attempt 3 → base * 4, capped at `maxBackoffMs`.
 */
export function computeJobBackoffMs(
  attempt: number,
  jobType: string,
  opts: { baseBackoffMs?: number; maxBackoffMs?: number } = {}
): number {
  const defaultDelay = jobOptionsFor(jobType as JobType).backoff.delay;
  const base = opts.baseBackoffMs ?? defaultDelay;
  const max = opts.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  return Math.min(max, base * 2 ** Math.max(0, attempt - 1));
}

/**
 * Polling worker over `scheduled_jobs` using Postgres `FOR UPDATE SKIP LOCKED`
 * via the `SECURITY DEFINER` `app_claim_scheduled_jobs()` helper (#13680).
 *
 * - Claims due `PENDING` jobs and expired-lease `PROCESSING` jobs in batches.
 * - Executes every handler inside `runWithVenueContext(venueId, ...)`.
 * - Fails closed without calling `runWithVenueContext` or the handler when
 *   `venueId` is missing/empty (or disagrees with `payload.venueId`).
 * - Immediately marks jobs `FAILED` with zero retries on `UnrecoverableError`.
 * - Renews the lease before each job of a batch, and skips a job another worker took over.
 * - Retries transient failures with exponential backoff up to `maxAttempts`.
 * - Fences every status write with `lockedBy: this.workerId` and `status: "PROCESSING"`
 *   so a stalled worker whose lease was reclaimed cannot clobber the new owner.
 */
export class PostgresJobWorker {
  readonly workerId: string;
  private readonly prisma: PrismaClient;
  private readonly handlers: JobHandlerMap;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly leaseMs: number;
  private readonly baseBackoffMs: number | undefined;
  private readonly maxBackoffMs: number;
  private readonly logger: PostgresJobWorkerLogger | undefined;
  private readonly now: () => Date;

  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<PollResult> | null = null;

  constructor(config: PostgresJobWorkerConfig) {
    this.prisma = config.prisma;
    this.handlers = config.handlers;
    this.workerId = config.workerId ?? `worker_${randomUUID()}`;
    this.pollIntervalMs = config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.batchSize = config.batchSize ?? DEFAULT_BATCH_SIZE;
    this.leaseMs = config.leaseMs ?? DEFAULT_LEASE_MS;
    this.baseBackoffMs = config.baseBackoffMs;
    this.maxBackoffMs = config.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.logger = config.logger;
    this.now = config.now ?? (() => new Date());
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNext(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
  }

  async pollOnce(): Promise<PollResult> {
    const claimedJobs = await this.claimBatch(this.now());
    const summary: PollResult = {
      claimed: claimedJobs.length,
      completed: 0,
      retried: 0,
      failed: 0,
    };

    for (const job of claimedJobs) {
      const outcome = await this.processJob(job);
      if (outcome !== null) summary[outcome] += 1;
    }

    return summary;
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const run = this.pollOnce()
        .catch((err) => {
          this.logger?.error({ workerId: this.workerId, err }, "scheduled job poll error");
          return { claimed: 0, completed: 0, retried: 0, failed: 0 };
        })
        .finally(() => {
          if (this.inFlight === run) {
            this.inFlight = null;
          }
          if (this.running) {
            this.scheduleNext(this.pollIntervalMs);
          }
        });
      this.inFlight = run;
    }, delayMs);
  }

  private claimBatch(now: Date): Promise<ScheduledJobRow[]> {
    return this.prisma.$transaction(async (tx) => {
      await assumeAppRole(tx);
      return tx.$queryRaw<ScheduledJobRow[]>`
        SELECT
          id,
          venue_id AS "venueId",
          job_type AS "jobType",
          job_key AS "jobKey",
          payload,
          run_at AS "runAt",
          locked_at AS "lockedAt",
          locked_by AS "lockedBy",
          attempts,
          max_attempts AS "maxAttempts",
          status,
          last_error AS "lastError",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM app_claim_scheduled_jobs(${this.workerId}, ${this.batchSize}, ${this.leaseMs}, ${now})
      `;
    });
  }

  /** `null` when another worker took the job over before its turn came; it runs there. */
  private async processJob(
    job: ScheduledJobRow
  ): Promise<"completed" | "retried" | "failed" | null> {
    const venueId = typeof job.venueId === "string" ? job.venueId.trim() : "";
    if (!venueId) {
      const reason = "missing venueId";
      this.logger?.error(
        { workerId: this.workerId, jobId: job.id, jobKey: job.jobKey, jobType: job.jobType },
        "scheduled job failed closed: missing venueId"
      );
      await this.failJob(job, null, reason, this.now());
      this.reportGivenUp(job, reportable(reason));
      return "failed";
    }

    const payloadVenueId = extractPayloadVenueId(job.payload);
    if (
      payloadVenueId !== undefined &&
      payloadVenueId.trim() !== "" &&
      payloadVenueId.trim() !== venueId
    ) {
      const reason = "payload venueId does not match job venueId";
      this.logger?.error(
        {
          workerId: this.workerId,
          jobId: job.id,
          jobKey: job.jobKey,
          jobType: job.jobType,
          venueId,
        },
        "scheduled job failed closed: venueId mismatch"
      );
      await this.failJob(job, venueId, reason, this.now());
      this.reportGivenUp(job, reportable(reason));
      return "failed";
    }

    if (!(await this.renewLease(job, venueId, this.now()))) {
      this.logger?.warn?.(
        { workerId: this.workerId, jobId: job.id, jobKey: job.jobKey, jobType: job.jobType },
        "scheduled job skipped: its lease passed to another worker"
      );
      return null;
    }

    try {
      await runWithVenueContext(venueId, () =>
        dispatchJob(this.handlers, {
          name: job.jobType,
          data: job.payload,
          attemptsMade: Math.max(0, job.attempts - 1),
          opts: { attempts: job.maxAttempts },
          updateData: async (nextData: unknown) => {
            await this.persistPayload(job, venueId, nextData, this.now());
          },
        })
      );
      await this.completeJob(job, venueId, this.now());
      return "completed";
    } catch (err) {
      const errorMessage = formatError(err);
      const isUnrecoverable = err instanceof UnrecoverableError;
      const exhausted = job.attempts >= job.maxAttempts;

      this.logger?.error(
        {
          workerId: this.workerId,
          jobId: job.id,
          jobKey: job.jobKey,
          jobType: job.jobType,
          venueId,
          attempts: job.attempts,
          maxAttempts: job.maxAttempts,
          unrecoverable: isUnrecoverable,
          err,
        },
        "scheduled job failed"
      );

      if (isUnrecoverable || exhausted) {
        await this.failJob(job, venueId, errorMessage, this.now());
        if (!isRefusedRecipient(err)) {
          this.reportGivenUp(job, reportable(describeWithoutMessage(err), err));
        }
        return "failed";
      }

      const backoffMs = computeJobBackoffMs(job.attempts, job.jobType, {
        ...(this.baseBackoffMs !== undefined ? { baseBackoffMs: this.baseBackoffMs } : {}),
        maxBackoffMs: this.maxBackoffMs,
      });
      const nextRunAt = new Date(this.now().getTime() + backoffMs);
      await this.retryJob(job, venueId, nextRunAt, errorMessage, this.now());
      return "retried";
    }
  }

  /** Nothing reruns a `FAILED` row, so each one is reported (#15711). */
  private reportGivenUp(job: ScheduledJobRow, error: Error): void {
    try {
      captureHandledError(error, { jobType: job.jobType });
    } catch (err) {
      this.logger?.error({ err, jobId: job.id }, "scheduled job failure could not be reported");
    }
  }

  /**
   * A batch is claimed on one lease and run in order, so a slow job can use up the lease of the
   * ones behind it. Each job starts on a fresh lease; `false` when it is no longer ours.
   */
  private renewLease(job: ScheduledJobRow, venueId: string, now: Date): Promise<boolean> {
    return inVenueTransaction(this.prisma, venueId, async (tx) => {
      const { count } = await tx.scheduledJob.updateMany({
        where: { id: job.id, venueId, status: "PROCESSING", lockedBy: this.workerId },
        data: { lockedAt: now, updatedAt: now },
      });
      return count > 0;
    });
  }

  private async persistPayload(
    job: ScheduledJobRow,
    venueId: string,
    nextData: unknown,
    now: Date
  ): Promise<void> {
    await inVenueTransaction(this.prisma, venueId, async (tx) => {
      await tx.scheduledJob.updateMany({
        where: {
          id: job.id,
          venueId,
          status: "PROCESSING",
          lockedBy: this.workerId,
        },
        data: {
          payload: nextData as Prisma.InputJsonValue,
          updatedAt: now,
        },
      });
    });
  }

  private async completeJob(job: ScheduledJobRow, venueId: string, now: Date): Promise<void> {
    await inVenueTransaction(this.prisma, venueId, async (tx) => {
      await tx.scheduledJob.updateMany({
        where: {
          id: job.id,
          venueId,
          status: "PROCESSING",
          lockedBy: this.workerId,
        },
        data: {
          status: "COMPLETED",
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          updatedAt: now,
        },
      });
    });
  }

  private async retryJob(
    job: ScheduledJobRow,
    venueId: string,
    nextRunAt: Date,
    lastError: string,
    now: Date
  ): Promise<void> {
    await inVenueTransaction(this.prisma, venueId, async (tx) => {
      await tx.scheduledJob.updateMany({
        where: {
          id: job.id,
          venueId,
          status: "PROCESSING",
          lockedBy: this.workerId,
        },
        data: {
          status: "PENDING",
          runAt: nextRunAt,
          lockedAt: null,
          lockedBy: null,
          lastError,
          updatedAt: now,
        },
      });
    });
  }

  private async failJob(
    job: ScheduledJobRow,
    venueId: string | null,
    lastError: string,
    now: Date
  ): Promise<void> {
    // When venueId is null (fail-closed path), inVenueTransaction leaves app.venue_id unset
    // (ADR-026 default-deny) — never bypasses RLS context.
    await inVenueTransaction(this.prisma, venueId, async (tx) => {
      await tx.scheduledJob.updateMany({
        where: {
          id: job.id,
          ...(venueId !== null ? { venueId } : {}),
          status: "PROCESSING",
          lockedBy: this.workerId,
        },
        data: {
          status: "FAILED",
          lockedAt: null,
          lockedBy: null,
          lastError,
          updatedAt: now,
        },
      });
    });
  }
}
