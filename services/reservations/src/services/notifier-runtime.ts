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
 * TYPED scheduler whose Redis connection is opened lazily. Replaces the
 * per-notifier lazy-singleton wrappers that duplicated this construction ritual.
 */
export interface NotifierRuntime {
  /**
   * Redis URL — the single source for the scheduler AND the in-process worker.
   * Null when NODE_ENV=production and REDIS_URL is unset: production must
   * never silently fall back to redis://localhost:6379, since no Redis is
   * provisioned there (see #4172, tracked separately in #3763). Notification
   * job scheduling is degraded, not the whole service.
   */
  readonly redisUrl: string | null;
  /** Typed job scheduler; opens Redis on the first schedule/cancel, not before. */
  readonly scheduler: NotifierScheduler;
  /** Twilio-backed SMS port when configured, else null. */
  readonly smsAdapter: SmsPort | null;
}

/**
 * Constructs the notifier runtime. Reads env once; performs no I/O — the
 * JobScheduler (whose constructor opens a Redis connection) is deferred to the
 * first schedule/cancel call so buildApp() stays side-effect-free.
 */
export function createNotifierRuntime(): NotifierRuntime {
  const isProduction = process.env.NODE_ENV === "production";
  const envRedisUrl = process.env.REDIS_URL;

  if (isProduction && !envRedisUrl) {
    // No Redis is provisioned in production (#3763). Falling back to
    // redis://localhost:6379 here would silently schedule reminder/waitlist
    // jobs against a connection that never delivers them. Surface this
    // loudly and greppably instead — the service still boots and serves
    // reservations traffic in a degraded (no job scheduling) mode.
    //
    // Requirement for whoever provisions it: the instance must be Redis >= 6.
    // `ioredis` is pinned to ^6 via root pnpm.overrides, and ioredis v6
    // defaults to the RESP3 protocol, which a Redis < 6 server cannot speak.
    // This requirement lives here rather than in the issue tracker because
    // #3763 (which raised it) is only answerable at provisioning time, and
    // this is the line a provisioner reads.
    serviceLog().error(
      "[ERROR] REDIS_URL is not set in production. Refusing to fall back to redis://localhost:6379 — " +
        "notification job scheduling (booking reminders, waitlist expiry, post-visit notifications) is disabled until REDIS_URL is configured (see #3763)."
    );
  }

  const redisUrl = envRedisUrl ?? (isProduction ? null : "redis://localhost:6379");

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

  // The JobScheduler constructor opens a Redis connection (and imports bullmq/ioredis),
  // so defer both module load and construction to the first schedule/cancel. This is the
  // ONE place the notifier scheduler is lazily connected — the wrappers that each did this are gone.
  let schedulerPromise: Promise<JobScheduler> | null = null;
  function connect(): Promise<JobScheduler> {
    if (!redisUrl) {
      // Never connect to redis://localhost:6379 as a blind guess (#4172).
      return Promise.reject(new JobQueueUnavailableError());
    }
    if (!schedulerPromise) {
      schedulerPromise = import("../jobs/index.js")
        .then(({ JobScheduler: JobSchedulerCtor }) => new JobSchedulerCtor({ redisUrl }))
        .catch((err) => {
          schedulerPromise = null;
          throw err;
        });
    }
    return schedulerPromise;
  }

  const lazyScheduler: NotifierScheduler = {
    // async so a throw from connect() (unconfigured REDIS_URL)
    // surfaces as a rejected promise, not an uncaught exception — callers
    // already await schedule()/cancel().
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

  return { redisUrl, scheduler: lazyScheduler, smsAdapter };
}
