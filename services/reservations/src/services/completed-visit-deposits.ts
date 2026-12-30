import type { FastifyBaseLogger } from "fastify";
import { captureHandledError } from "@mbe/sentry/node";
import { prisma } from "./database.js";
import { DepositTransitionError } from "./deposit-state-machine.js";
import {
  DepositConcurrentUpdateError,
  DepositWrittenOffUncollectableError,
  type DepositService,
} from "./deposit.js";
import type { ReservationEventActor } from "./reservation-events.js";
import { createSweepTimer, type SweepTimer } from "./sweep-timer.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * A deposit only guarantees that the guest comes, so a completed visit lets it go (#14411).
 * `transitions.updateByStaff` releases it at once; the sweep below catches what that misses
 * (#14685): a release Stripe refused, a process that died before starting one, and a deposit
 * whose authorization webhook arrived after the visit was completed.
 *
 * Safe to run from several replicas: the deposit's compare-and-swap lets one of them win.
 */

/** A visit completed this recently may still be releasing its own deposit. */
const GRACE_MS = 5 * 60 * 1000;
/**
 * Each failed try adds two entries to the booking's history, so a card hold is not retried forever.
 * Long enough to outlast Stripe replaying a stored error for the same idempotency key (24 hours).
 */
const RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 50;
const DEFAULT_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_STARTUP_DELAY_MS = 2 * 60 * 1000;

const SWEEP_ACTOR: ReservationEventActor = { type: "system", id: "completed-visit-deposits" };

/**
 * Settles a held deposit after a visit: charges an agreed table upgrade fee and releases the rest.
 * False when something else settled it first, which is no failure.
 */
export async function releaseVisitDeposit(
  deposits: Pick<DepositService, "settleVisit">,
  depositId: string,
  options: { actor?: ReservationEventActor; waiveFee?: boolean } = {}
): Promise<boolean> {
  try {
    await deposits.settleVisit(depositId, options);
    return true;
  } catch (err) {
    if (
      err instanceof DepositConcurrentUpdateError ||
      err instanceof DepositTransitionError ||
      err instanceof DepositWrittenOffUncollectableError
    ) {
      return false;
    }
    throw err;
  }
}

export interface CompletedVisitDepositSweeperDeps {
  getVenueIds(): Promise<string[]>;
  deposits: Pick<DepositService, "settleVisit" | "confirmVisitCharge">;
  log: Pick<FastifyBaseLogger, "error">;
  now?: () => Date;
}

async function sweepVenue(
  { deposits, log, now = () => new Date() }: CompletedVisitDepositSweeperDeps,
  venueId: string
): Promise<number> {
  const nowMs = now().getTime();
  const retryFrom = new Date(nowMs - RETRY_WINDOW_MS);
  const stuck = await prisma.deposit.findMany({
    where: {
      status: "held",
      reservation: {
        venueId,
        status: "COMPLETED",
        updatedAt: { lt: new Date(nowMs - GRACE_MS) },
      },
      OR: [
        // A saved card is not held at Stripe: after the window its fee is given up instead.
        { stripePaymentIntentId: null },
        { heldAt: { gte: retryFrom } },
        { reservation: { updatedAt: { gte: retryFrom } } },
      ],
    },
    orderBy: { heldAt: "asc" },
    take: BATCH_SIZE,
    select: { id: true, heldAt: true, reservation: { select: { updatedAt: true } } },
  });
  let released = 0;
  for (const { id: depositId, heldAt, reservation } of stuck) {
    const waiveFee = ![heldAt, reservation?.updatedAt].some((at) => at && at >= retryFrom);
    try {
      if (await releaseVisitDeposit(deposits, depositId, { actor: SWEEP_ACTOR, waiveFee })) {
        released += 1;
      }
    } catch (err) {
      log.error({ err, venueId, depositId }, "Deposit still held after its visit was completed");
      captureHandledError(err, { depositId });
    }
  }
  await confirmCharges({ deposits, log }, venueId, nowMs);
  return released;
}

/** Checks each upgrade-fee charge with Stripe once, since a lost answer leaves one unconfirmed. */
async function confirmCharges(
  { deposits, log }: Pick<CompletedVisitDepositSweeperDeps, "deposits" | "log">,
  venueId: string,
  nowMs: number
): Promise<void> {
  const charged = await prisma.deposit.findMany({
    where: {
      status: "partial_refunded",
      upgradeFeeChargedCents: { not: null },
      upgradeFeeCheckedAt: null,
      refundedAt: { lt: new Date(nowMs - GRACE_MS) },
      reservation: { venueId },
    },
    select: { id: true },
  });
  for (const { id: depositId } of charged) {
    try {
      await deposits.confirmVisitCharge(depositId, SWEEP_ACTOR);
    } catch (err) {
      log.error({ err, venueId, depositId }, "Table upgrade fee is not confirmed as charged");
      captureHandledError(err, { depositId });
    }
  }
}

/** One sweep over every venue; returns how many deposits it released. */
export async function sweepCompletedVisitDeposits(
  deps: CompletedVisitDepositSweeperDeps
): Promise<number> {
  let released = 0;
  for (const venueId of await deps.getVenueIds()) {
    try {
      released += await runWithVenueContext(venueId, () => sweepVenue(deps, venueId));
    } catch (err) {
      deps.log.error({ err, venueId }, "Completed-visit deposit sweep failed for a venue");
    }
  }
  return released;
}

/** Interval timer around the sweep. */
export function createCompletedVisitDepositSweeper(
  deps: CompletedVisitDepositSweeperDeps,
  opts: { intervalMs?: number; startupDelayMs?: number } = {}
): SweepTimer {
  return createSweepTimer(
    () => sweepCompletedVisitDeposits(deps),
    (err) => deps.log.error({ err }, "Completed-visit deposit sweep failed"),
    {
      intervalMs: opts.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS,
      startupDelayMs: opts.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS,
    }
  );
}
