import { serviceLog } from "./service-log.js";

import type { JobScheduler, JobType, JobPayloadMap, ScheduleOptions } from "../jobs/index.js";
import { TwilioSmsAdapter } from "../notifications/index.js";
import type { SmsPort } from "../notifications/index.js";
import { withVenuePhoneCountry } from "../notifications/venue-phone-sms.js";
import { getPhoneCountry } from "./venue-phone-country.js";

/**
 * The slice of the real typed JobScheduler the reservations notifiers depend
 * on. Projected from JobScheduler with `Pick` so the jobType→payload
 * compile-time binding — `schedule<T>(jobType: T, payload: JobPayloadMap[T], …)`
 * — survives the injection seam. Notifiers depend on this instead of each
 * re-declaring a narrower, untyped `{ schedule(jobType: string, payload: unknown) }`
 * and casting back to the typed shape at the call site.
 */
export type NotifierScheduler = Pick<JobScheduler, "schedule" | "cancel" | "requeue">;

/**
 * Thrown by the runtime scheduler when no job queue is configured (production
 * with REDIS_URL unset, #3763). Distinct from a transient Redis failure so a
 * caller on a user-facing path can degrade — do the immediate work, skip the
 * delayed job — instead of failing the request (#8257).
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
 * TYPED scheduler that connects lazily. Replaces the per-notifier
 * lazy-singleton wrappers that duplicated this construction ritual.
 */
export interface NotifierRuntime {
  /**
   * Redis URL — the single source for the BullMQ scheduler AND in-process worker.
   * Null whenever REDIS_URL is unset (including NODE_ENV=production): the runtime
   * falls back cleanly to the Postgres-backed durable job queue
   * (`PostgresJobScheduler` + `PostgresJobWorker`, #13681) instead of dialing
   * `redis://localhost:6379` or rejecting with `JobQueueUnavailableError`.
   */
  readonly redisUrl: string | null;
  /** Typed job scheduler; connects lazily on the first schedule/cancel/requeue. */
  readonly scheduler: NotifierScheduler;
  /** Twilio-backed SMS port when configured, else null. */
  readonly smsAdapter: SmsPort | null;
}

/**
 * Constructs the notifier runtime. Reads env once; performs no I/O — the
 * underlying scheduler (`JobScheduler` when `REDIS_URL` is configured, else
 * `PostgresJobScheduler`) is deferred to the first schedule/cancel/requeue call
 * so buildApp() stays side-effect-free.
 */
export function createNotifierRuntime(): NotifierRuntime {
  const isProduction = process.env.NODE_ENV === "production";
  const envRedisUrl = process.env.REDIS_URL?.trim();
  const redisUrl = envRedisUrl || null;

  if (isProduction && !redisUrl) {
    // No Redis is provisioned in production (#3763 / #13679). Fall back cleanly
    // to the Postgres durable job queue (scheduled_jobs, #13680 / #13681)
    // instead of dialing redis://localhost:6379 or rejecting with
    // JobQueueUnavailableError.
    serviceLog().info(
      "REDIS_URL is not set in production; using Postgres durable job queue (scheduled_jobs)."
    );
  }

  const smsAdapter: SmsPort | null =
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER
      ? withVenuePhoneCountry(
          new TwilioSmsAdapter({
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            client: require("twilio")(
              process.env.TWILIO_ACCOUNT_SID,
              process.env.TWILIO_AUTH_TOKEN
            ) as never,
            fromNumber: process.env.TWILIO_FROM_NUMBER,
          }),
          async (venueId) => getPhoneCountry((await import("./database.js")).prisma, venueId)
        )
      : null;

  // Defer both module load and construction to the first schedule/cancel/requeue.
  // When REDIS_URL is set, use the existing BullMQ JobScheduler unchanged;
  // otherwise fall back to the Postgres-backed durable job queue.
  let schedulerPromise: Promise<NotifierScheduler> | null = null;
  function connect(): Promise<NotifierScheduler> {
    if (!schedulerPromise) {
      if (redisUrl) {
        schedulerPromise = import("../jobs/index.js")
          .then(({ JobScheduler: JobSchedulerCtor }) => new JobSchedulerCtor({ redisUrl }))
          .catch((err) => {
            schedulerPromise = null;
            throw err;
          });
      } else {
        schedulerPromise = Promise.all([
          import("./postgres-job-scheduler.js"),
          import("./database.js"),
        ])
          .then(
            ([{ PostgresJobScheduler: PostgresJobSchedulerCtor }, { prisma }]) =>
              new PostgresJobSchedulerCtor({ prisma })
          )
          .catch((err) => {
            schedulerPromise = null;
            throw err;
          });
      }
    }
    return schedulerPromise;
  }

  const lazyScheduler: NotifierScheduler = {
    // async so a throw from connect() surfaces as a rejected promise, not an
    // uncaught exception — callers already await schedule()/cancel()/requeue().
    async schedule<T extends JobType>(
      jobType: T,
      payload: JobPayloadMap[T],
      delayMs: number,
      jobId?: string,
      ...options: [ScheduleOptions?]
    ): Promise<string> {
      return (await connect()).schedule(jobType, payload, delayMs, jobId, ...options);
    },
    async cancel(jobId: string): Promise<boolean> {
      return (await connect()).cancel(jobId);
    },
    async requeue<T extends JobType>(jobType: T, payload: JobPayloadMap[T], jobId: string) {
      return (await connect()).requeue(jobType, payload, jobId);
    },
  };

  return { redisUrl, scheduler: lazyScheduler, smsAdapter };
}
