import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { DEFAULT_QUEUE_NAME, jobOptionsFor } from "./job-types.js";
import type { JobType, JobPayloadMap } from "./job-types.js";

export interface JobSchedulerConfig {
  redisUrl: string;
  queueName?: string;
}

export interface ScheduleOptions {
  /**
   * Run again even when a job under this id has already finished. Without it, a finished job
   * keeps its id and the call does nothing.
   */
  rerun?: boolean;
}

export interface CancelOptions {
  /**
   * True when cancelling an unsent job because its booking moved inside the
   * reminder's lead window. Records a durable marker so a later move back out
   * restores the reminder, without marking already-sent or absent jobs (#15242).
   */
  forMove?: boolean;
  /** Reservation venue for move effects running outside a request context. */
  venueId?: string;
}

/** BullMQ states representing a job that has not started or finished running. */
const UNSENT_JOB_STATES: Record<string, true> = {
  delayed: true,
  waiting: true,
  prioritized: true,
  paused: true,
};

export class JobScheduler {
  private readonly queue: Queue;
  private readonly redis: Redis;
  private readonly queueName: string;

  constructor(config: JobSchedulerConfig) {
    this.queueName = config.queueName ?? DEFAULT_QUEUE_NAME;
    this.redis = new Redis(config.redisUrl, {
      maxRetriesPerRequest: null,
      // Defer the connection to the first command so constructing a JobScheduler
      // is side-effect-free. Without this, ioredis connects eagerly and (with
      // maxRetriesPerRequest: null) retries forever, so merely building app
      // wiring — e.g. createDefaultWaitlistNotifier() in reservations — opens a
      // background ECONNREFUSED loop in tests/CI where no Redis is present.
      lazyConnect: true,
    });

    this.queue = new Queue(this.queueName, {
      connection: this.redis,
    });
  }

  private moveCancelMarkerKey(jobId: string): string {
    return `${this.queueName}:move-cancelled:${jobId}`;
  }

  private async addJob<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    delayMs: number,
    jobId?: string
  ): Promise<string> {
    const job = await this.queue.add(jobType, payload, {
      delay: delayMs,
      ...jobOptionsFor(jobType),
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 50 },
      ...(jobId !== undefined ? { jobId } : {}),
    });
    return job.id as string;
  }

  /**
   * Schedule a one-time delayed job.
   * @param jobType  The type of job to run.
   * @param payload  Typed payload for the job.
   * @param delayMs  Milliseconds to delay before processing (0 = immediate).
   * @param jobId    Optional id; a second job under a live id is ignored.
   * @param options  See {@link ScheduleOptions}.
   * @returns The created job ID.
   */
  async schedule<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    delayMs: number,
    jobId?: string,
    options?: ScheduleOptions
  ): Promise<string> {
    if (options?.rerun && jobId !== undefined) {
      await this.cancel(jobId);
    } else if (jobId !== undefined) {
      await this.redis.del(this.moveCancelMarkerKey(jobId));
    }
    return this.addJob(jobType, payload, delayMs, jobId);
  }

  /**
   * Replace an unsent job at a new delay, or restore one that was previously
   * cancelled by a move (`cancel(jobId, { forMove: true })`). Never creates a
   * job that was never scheduled, permanently cancelled, or already sent/active/failed.
   * @returns `true` if a job was replaced or restored, `false` otherwise.
   */
  async replaceIfPresent<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    delayMs: number,
    jobId: string
  ): Promise<boolean> {
    const markerKey = this.moveCancelMarkerKey(jobId);
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (!UNSENT_JOB_STATES[state]) {
        return false;
      }
      let removed: boolean;
      try {
        removed = (await this.queue.remove(jobId)) === 1;
      } catch {
        return false;
      }
      if (!removed) return false;
      await this.redis.del(markerKey);
      try {
        await this.addJob(jobType, payload, delayMs, jobId);
      } catch (err) {
        // Preserve a durable marker so a transient enqueue failure does not lose the reminder.
        await this.redis.set(markerKey, "1").catch(() => {});
        throw err;
      }
      return true;
    }

    // No live job in BullMQ: atomically claim the durable move-cancel marker if present.
    const hadMarker = (await this.redis.del(markerKey)) === 1;
    if (!hadMarker) return false;
    try {
      await this.addJob(jobType, payload, delayMs, jobId);
    } catch (err) {
      await this.redis.set(markerKey, "1").catch(() => {});
      throw err;
    }
    return true;
  }

  /**
   * Make sure a runnable job exists under `jobId`, for a caller that knows the
   * work is still owed (the closure outcome sweeper). BullMQ treats an id held
   * in ANY state, including retained failed / completed jobs, as a duplicate,
   * so a plain `schedule` would silently do nothing. Here:
   *  - no job → add it (`added`);
   *  - failed or completed → remove it and add it again under the same id
   *    (`requeued`), so replicas still dedupe on that id;
   *  - waiting / delayed / active / etc. → leave it (`live`).
   */
  async requeue<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    jobId: string
  ): Promise<"added" | "requeued" | "live"> {
    const existing = await this.queue.getJob(jobId);
    if (!existing) {
      await this.schedule(jobType, payload, 0, jobId);
      return "added";
    }
    const state = await existing.getState();
    if (state !== "failed" && state !== "completed") return "live";
    await existing.remove();
    await this.schedule(jobType, payload, 0, jobId);
    return "requeued";
  }

  /**
   * Schedule a recurring cron job.
   * @param jobType        The type of job to run.
   * @param payload        Typed payload for the job.
   * @param cronExpression Cron expression (e.g. "0 9 * * *").
   */
  async scheduleCron<T extends JobType>(
    jobType: T,
    payload: JobPayloadMap[T],
    cronExpression: string
  ): Promise<void> {
    const schedulerId = `${jobType}:cron`;
    await this.queue.upsertJobScheduler(
      schedulerId,
      {
        pattern: cronExpression,
      },
      {
        name: jobType,
        data: payload,
        opts: { ...jobOptionsFor(jobType) },
      }
    );
  }

  /**
   * Cancel a scheduled job by its job ID.
   * Never throws when removing a missing/locked job: resolves `true` when a
   * job was removed, `false` when there was none (or it could not be removed).
   *
   * Without `options.forMove`, any durable move-cancel marker for `jobId` is
   * cleared (permanent cancellation). With `options.forMove`, only an unsent
   * job is removed and durably marked; already-sent/active/failed or absent
   * jobs are left untouched (preserving any existing marker across repeated moves).
   * @param jobId The job ID to cancel.
   */
  async cancel(jobId: string, options?: CancelOptions): Promise<boolean> {
    const markerKey = this.moveCancelMarkerKey(jobId);
    if (options?.forMove) {
      const existing = await this.queue.getJob(jobId);
      if (!existing) return false;
      const state = await existing.getState();
      if (!UNSENT_JOB_STATES[state]) return false;
      let removed: boolean;
      try {
        removed = (await this.queue.remove(jobId)) === 1;
      } catch {
        return false;
      }
      if (!removed) return false;
      await this.redis.set(markerKey, "1");
      return true;
    }

    await this.redis.del(markerKey).catch(() => {});
    try {
      return (await this.queue.remove(jobId)) === 1;
    } catch {
      // Job may already be processed or not exist — nothing was removed
      return false;
    }
  }

  /**
   * Gracefully close BullMQ queue and Redis connections.
   */
  async close(): Promise<void> {
    await this.queue.close();
    await this.redis.quit();
  }
}
