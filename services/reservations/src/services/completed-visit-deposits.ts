import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./database.js";
import { DepositTransitionError } from "./deposit-state-machine.js";
import { DepositConcurrentUpdateError, type DepositService } from "./deposit.js";
import type { ReservationEventActor } from "./reservation-events.js";
import { createSweepTimer, type SweepTimer } from "./sweep-timer.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * A deposit only guarantees that the guest comes, so a completed visit lets it go (#14411).
 * `transitions.updateByStaff` releases it at once; the sweep below catches what that misses
 * (#14685): a release Stripe refused, a process that died in between, and a deposit whose
 * authorization webhook arrived after the visit was completed.
 *
 * Safe to run from several replicas: the deposit's compare-and-swap lets one of them win.
 */

/** A visit completed this recently may still be releasing its own deposit. */
const GRACE_MS = 5 * 60 * 1000;
const BATCH_SIZE = 50;
const DEFAULT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_STARTUP_DELAY_MS = 2 * 60 * 1000;

const SWEEP_ACTOR: ReservationEventActor = { type: "system", id: "completed-visit-deposits" };

/** Releases a held deposit. False when something else settled it first, which is no failure. */
export async function releaseVisitDeposit(
  deposits: Pick<DepositService, "refund">,
  depositId: string,
  actor?: ReservationEventActor
): Promise<boolean> {
  try {
    await deposits.refund(depositId, { actor });
    return true;
  } catch (err) {
    if (err instanceof DepositConcurrentUpdateError || err instanceof DepositTransitionError) {
      return false;
    }
    throw err;
  }
}

export interface CompletedVisitDepositSweeperDeps {
  getVenueIds(): Promise<string[]>;
  deposits: Pick<DepositService, "refund">;
  log: Pick<FastifyBaseLogger, "error">;
  now?: () => Date;
}

async function sweepVenue(
  { deposits, log, now = () => new Date() }: CompletedVisitDepositSweeperDeps,
  venueId: string
): Promise<number> {
  const stuck = await prisma.deposit.findMany({
    where: {
      status: "held",
      reservation: {
        venueId,
        status: "COMPLETED",
        updatedAt: { lt: new Date(now().getTime() - GRACE_MS) },
      },
    },
    // Newest first, so holds that can never be released cannot crowd out the rest.
    orderBy: { heldAt: "desc" },
    take: BATCH_SIZE,
    select: { id: true },
  });
  let released = 0;
  for (const { id: depositId } of stuck) {
    try {
      if (await releaseVisitDeposit(deposits, depositId, SWEEP_ACTOR)) released += 1;
    } catch (err) {
      log.error({ err, venueId, depositId }, "Deposit still held after its visit was completed");
    }
  }
  return released;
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
