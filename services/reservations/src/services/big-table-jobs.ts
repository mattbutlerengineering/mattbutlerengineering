import type { Reservation } from "@mbe/types";
import { JOB_TYPES, type BigTableEmailKind } from "../jobs/job-types.js";
import { buildReminderOps } from "../transitions/plan.js";
import type { NotifierScheduler } from "./notifier-runtime.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/**
 * The durable queue behind the Big Table emails (#13980). One job id per thing
 * that happened, so the Stripe webhook, a replay of it and a repeated guest
 * click all land on the same job.
 */
type Queue = Pick<NotifierScheduler, "schedule">;

interface Logger {
  error(details: object, msg: string): void;
}

let queue: Queue | null = null;
let logger: Logger = { error: () => undefined };

export function setBigTableJobs(next: Queue | null, log: Logger): void {
  queue = next;
  logger = log;
}

export const bigTableJobId = (emailKind: BigTableEmailKind, id: string): string =>
  `big-table_${emailKind}_${id}`;

/** An email must never fail the answer that already committed; it is logged instead. */
async function swallow(details: object, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    logger.error(
      { ...details, errorName: error instanceof Error ? error.name : typeof error },
      "Big Table email could not be queued"
    );
  }
}

export async function queueBigTableEmail(
  emailKind: BigTableEmailKind,
  venueId: string,
  id: string
): Promise<void> {
  const jobs = queue;
  if (!jobs) return;
  await swallow({ emailKind, venueId, id }, () =>
    jobs.schedule(
      JOB_TYPES.BIG_TABLE_EMAIL,
      { emailKind, venueId, id },
      0,
      bigTableJobId(emailKind, id)
    )
  );
}

/**
 * Accept writes its reservations directly, so no transition plans their messages:
 * queue the confirmation and the venue notice, and one set of reminders on the
 * anchor (lowest id) reservation.
 */
export async function announceEventAccepted(venueId: string, eventId: string): Promise<void> {
  const jobs = queue;
  if (!jobs) return;
  await swallow({ venueId, eventId }, async () => {
    const found = await inVenueTransaction(prisma, venueId, async (tx) => ({
      proposal: await tx.eventProposal.findFirst({ where: { venueId, eventId } }),
      anchor: await tx.reservation.findFirst({
        where: { venueId, eventId },
        orderBy: { id: "asc" },
      }),
    }));
    if (!found.proposal) return;
    await queueBigTableEmail("confirmation", venueId, found.proposal.id);
    await queueBigTableEmail("accepted", venueId, found.proposal.id);
    if (!found.anchor) return;
    const anchor: Pick<Reservation, "id" | "venueId" | "startTime"> = {
      id: found.anchor.id,
      venueId,
      startTime: found.anchor.startTime.toISOString(),
    };
    for (const op of buildReminderOps(anchor, new Date(), "schedule")) {
      if (op.op === "schedule") {
        await jobs.schedule(op.jobType, op.payload, op.delayMs, op.jobId);
      }
    }
  });
}
