import type { PrismaClient } from "../generated/prisma/index.js";
import { serviceLog } from "./service-log.js";

import type { JobScheduler, JobType, JobPayloadMap } from "../jobs/index.js";
import { TwilioSmsAdapter } from "../notifications/index.js";
import type { SmsPort } from "../notifications/index.js";

/**
 * The slice of the real typed JobScheduler the reservations notifiers depend
 * on. Projected from JobScheduler with `Pick` so the jobType→payload
 * compile-time binding — `schedule<T>(jobType: T, payload: JobPayloadMap[T], …)`
 * — survives the injection seam. Notifiers depend on this instead of each
 * re-declaring a narrower, untyped `{ schedule(jobType: string, payload: unknown) }`
 * and casting back to the typed shape at the call site.
 */
export type NotifierScheduler = Pick<JobScheduler, "schedule" | "cancel" | "requeue">;

/** Active durable job queue backend selected by `createNotifierRuntime`. */
export type JobQueueBackend = "bullmq" | "postgres";

/** Optional dependencies for `createNotifierRuntime`. */
export interface CreateNotifierRuntimeOptions {
  /** Prisma client passed to `PostgresJobScheduler` when `REDIS_URL` is unset. */
  prisma?: PrismaClient;
}

/**
 * Thrown by the runtime scheduler when no job queue is configured.
 * Retained so callers that degrade gracefully on queue unavailability keep
 * their catch branch intact (#8257).
 */
export class JobQueueUnavailableError extends Error {
  constructor() {
    super(
      "Cannot schedule/cancel notification jobs: REDIS_URL is not configured in production (see #3763)."
    );
    this.name = "JobQueueUnavailableError";
  }
}

/**
 * Single owner of the reservations notifier infrastructure. Reads the env vars
 * the notifiers used to each re-read (Twilio, REDIS_URL) once and hands out a
 * TYPED scheduler whose backend connection is opened lazily. Replaces the
 * per-notifier lazy-singleton wrappers that duplicated this construction ritual.
 */
export interface NotifierRuntime {
  /**
   * Redis URL when configured; `null` when `REDIS_URL` is unset (including
   * `NODE_ENV=production`), in which case scheduling falls back to the Postgres
   * durable job queue (`ScheduledJob`) instead of dialing `redis://localhost:6379`.
   */
  readonly redisUrl: string | null;
  /** Selected queue backend (`"bullmq"` when `REDIS_URL` is set, else `"postgres"`). */
  readonly backend: JobQueueBackend;
  /** Typed job scheduler; initializes the selected backend on first use, not before. */
  readonly scheduler: NotifierScheduler;
  /** Twilio-backed SMS port when configured, else null. */
  readonly smsAdapter: SmsPort | null;
}

/**
 * Constructs the notifier runtime. Reads env once; performs no I/O — backend
 * scheduler construction (BullMQ Redis connection or Postgres scheduler) is
 * deferred to the first schedule/cancel/requeue call so buildApp() stays
 * side-effect-free.
 */
export function createNotifierRuntime(options: CreateNotifierRuntimeOptions = {}): NotifierRuntime {
  const redisUrl = process.env.REDIS_URL?.trim() || null;
  const backend: JobQueueBackend = redisUrl ? "bullmq" : "postgres";

  if (!redisUrl && process.env.NODE_ENV !== "test") {
    serviceLog().info(
      "REDIS_URL is not set — using Postgres durable job queue (ScheduledJob) for notification scheduling; no Redis connection will be opened."
    );
  }

  const smsAdapter: SmsPort | null =
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER
      ? new TwilioSmsAdapter({
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          client: require("twilio")(
            process.env.TWILIO_ACCOUNT_SID,
            process.env.TWILIO_AUTH_TOKEN
          ) as never,
          fromNumber: process.env.TWILIO_FROM_NUMBER,
        })
      : null;

  // Defer both module load and construction to the first schedule/cancel/requeue
  // call so buildApp() performs no Redis or database I/O.
  let schedulerPromise: Promise<NotifierScheduler> | null = null;
  function connect(): Promise<NotifierScheduler> {
    if (!schedulerPromise) {
      schedulerPromise = redisUrl
        ? import("../jobs/index.js")
            .then(({ JobScheduler: JobSchedulerCtor }) => new JobSchedulerCtor({ redisUrl }))
            .catch((err) => {
              schedulerPromise = null;
              throw err;
            })
        : Promise.all([
            import("./postgres-job-scheduler.js"),
            options.prisma ? Promise.resolve({ prisma: options.prisma }) : import("./database.js"),
          ])
            .then(
              ([{ PostgresJobScheduler }, { prisma: client }]) =>
                new PostgresJobScheduler({ prisma: client })
            )
            .catch((err) => {
              schedulerPromise = null;
              throw err;
            });
    }
    return schedulerPromise;
  }

  const lazyScheduler: NotifierScheduler = {
    async schedule<T extends JobType>(
      jobType: T,
      payload: JobPayloadMap[T],
      delayMs: number,
      jobId?: string
    ): Promise<string> {
      return (await connect()).schedule(jobType, payload, delayMs, jobId);
    },
    async cancel(jobId: string): Promise<boolean> {
      return (await connect()).cancel(jobId);
    },
    async requeue<T extends JobType>(jobType: T, payload: JobPayloadMap[T], jobId: string) {
      return (await connect()).requeue(jobType, payload, jobId);
    },
  };

  return { redisUrl, backend, scheduler: lazyScheduler, smsAdapter };
}
