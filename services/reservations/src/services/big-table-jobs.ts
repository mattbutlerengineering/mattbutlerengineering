import type { Reservation } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import {
  JOB_TYPES,
  jobOptionsFor,
  type BigTableEmailKind,
  type BigTableEmailPayload,
  type EventHoldExpiryPayload,
  type PostVisitFeedbackPayload,
  type ReminderPayload,
} from "../jobs/job-types.js";
import { buildReminderOps } from "../transitions/plan.js";
import type { ReminderJobType } from "../transitions/ports.js";
import { EVENT_HOLD_MINUTES } from "./event-window.js";
import type { NotifierScheduler } from "./notifier-runtime.js";

/**
 * The durable queue behind the Big Table emails (#13980). One job id per thing
 * that happened, so the Stripe webhook, a redelivery of it and a repeated guest
 * click all land on the same job.
 *
 * Callers stage jobs inside the transaction that records the answer, then run
 * the returned function once it has committed.
 *
 * - `outbox` (the Postgres queue, which production uses): the job rows are
 *   written in that transaction, so the answer and its jobs commit together. A
 *   failed write fails the whole operation, and its existing retry (webhook
 *   redelivery, or the guest or staff clicking again) repairs it.
 * - Otherwise (Redis): jobs are scheduled after the commit, each on its own. A
 *   failure is logged. A redelivered webhook re-queues an accept; nothing
 *   re-queues a decline.
 */
type Queue = Pick<NotifierScheduler, "schedule">;

interface Logger {
  error(details: object, msg: string): void;
}

/** Run after the transaction commits. */
export type AfterCommit = () => Promise<void>;

interface JobSpec {
  jobType: typeof JOB_TYPES.BIG_TABLE_EMAIL | typeof JOB_TYPES.EVENT_HOLD_EXPIRY | ReminderJobType;
  payload: BigTableEmailPayload | EventHoldExpiryPayload | ReminderPayload;
  delayMs: number;
  jobId: string;
}

let queue: Queue | null = null;
let logger: Logger = { error: () => undefined };
let outbox = false;

export function setBigTableJobs(
  next: Queue | null,
  log: Logger,
  options: { outbox?: boolean } = {}
): void {
  queue = next;
  logger = log;
  outbox = options.outbox ?? false;
}

export const bigTableJobId = (emailKind: BigTableEmailKind, id: string): string =>
  `big-table_${emailKind}_${id}`;

const emailJob = (emailKind: BigTableEmailKind, venueId: string, id: string): JobSpec => ({
  jobType: JOB_TYPES.BIG_TABLE_EMAIL,
  payload: { emailKind, venueId, id },
  delayMs: 0,
  jobId: bigTableJobId(emailKind, id),
});

/** An email must never fail an answer that already committed; it is logged instead. */
async function scheduleOne(jobs: Queue, spec: JobSpec): Promise<void> {
  try {
    await jobs.schedule(spec.jobType, spec.payload, spec.delayMs, spec.jobId);
  } catch (error) {
    logger.error(
      { jobId: spec.jobId, errorName: error instanceof Error ? error.name : typeof error },
      "Big Table job could not be queued"
    );
  }
}

/**
 * One post-visit send per event (#14214): every table asks under the same job id,
 * and the Postgres queue keeps that row once it has run, so later asks do nothing.
 * The Redis queue forgets an id after 100 completed jobs. A failure throws, so
 * the asking job is retried.
 */
export async function queueEventThankYou(
  eventId: string,
  payload: PostVisitFeedbackPayload
): Promise<void> {
  if (!queue) throw new Error("Big Table job queue is not configured");
  await queue.schedule(
    JOB_TYPES.POST_VISIT_FEEDBACK,
    { ...payload, eventSend: true },
    0,
    `post-visit_event_${eventId}`
  );
}

async function stage(
  tx: Prisma.TransactionClient,
  venueId: string,
  specs: JobSpec[]
): Promise<AfterCommit> {
  const jobs = queue;
  if (!jobs) return async () => undefined;
  if (!outbox) {
    return async () => {
      for (const spec of specs) await scheduleOne(jobs, spec);
    };
  }
  const now = Date.now();
  await tx.scheduledJob.createMany({
    data: specs.map((spec) => ({
      venueId,
      jobKey: spec.jobId,
      jobType: spec.jobType,
      payload: spec.payload as unknown as Prisma.InputJsonValue,
      runAt: new Date(now + spec.delayMs),
      maxAttempts: jobOptionsFor(spec.jobType).attempts,
      status: "PENDING" as const,
      attempts: 0,
    })),
    skipDuplicates: true,
  });
  return async () => undefined;
}

export function stageBigTableEmail(
  tx: Prisma.TransactionClient,
  emailKind: BigTableEmailKind,
  venueId: string,
  id: string
): Promise<AfterCommit> {
  return stage(tx, venueId, [emailJob(emailKind, venueId, id)]);
}

/** Extra time for a guest already typing their card when the hold runs out. */
const EVENT_PAYMENT_GRACE_MINUTES = 15;

/** Looks at an unpaid event once its time to pay is over, so its tables go back on sale (#14341). */
export function stageEventHoldExpiry(
  tx: Prisma.TransactionClient,
  venueId: string,
  eventId: string
): Promise<AfterCommit> {
  return stage(tx, venueId, [
    {
      jobType: JOB_TYPES.EVENT_HOLD_EXPIRY,
      payload: { eventId, venueId },
      delayMs: (EVENT_HOLD_MINUTES + EVENT_PAYMENT_GRACE_MINUTES) * 60_000,
      jobId: `${JOB_TYPES.EVENT_HOLD_EXPIRY}_${eventId}`,
    },
  ]);
}

/**
 * Accept writes its reservations directly, so no transition plans their messages:
 * the confirmation, the venue notice, and reminders for every table. Only one
 * table sends each reminder (see `big-table-email-job.ts`), so cancelling one
 * table leaves the event reminded.
 */
export async function stageEventAccepted(
  tx: Prisma.TransactionClient,
  venueId: string,
  eventId: string,
  proposalId: string
): Promise<AfterCommit> {
  const rows = await tx.reservation.findMany({ where: { venueId, eventId } });
  const now = new Date();
  const reminders = rows.flatMap((row) => {
    const subject: Pick<Reservation, "id" | "venueId" | "startTime"> = {
      id: row.id,
      venueId,
      startTime: row.startTime.toISOString(),
    };
    return buildReminderOps(subject, now, "schedule").flatMap((op) =>
      op.op === "schedule" ? [op as JobSpec] : []
    );
  });
  return stage(tx, venueId, [
    emailJob("confirmation", venueId, proposalId),
    emailJob("accepted", venueId, proposalId),
    ...reminders,
  ]);
}
