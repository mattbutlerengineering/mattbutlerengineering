import type { ReservationHold } from "@mbe/types";
import { JOB_TYPES, type HoldExpiryPayload } from "../jobs/index.js";

/** Runs the check just after the expiry, as a hold still stands at that very instant. */
const AFTER_EXPIRY_MS = 1000;

export interface ClaimedHoldWatchDeps {
  schedule(
    jobType: typeof JOB_TYPES.HOLD_EXPIRY,
    payload: HoldExpiryPayload,
    delayMs: number,
    jobId: string
  ): Promise<unknown>;
  /** Reads a hold. Reading one that ran out clears it and offers its table to the next guest. */
  getHold(id: string): Promise<ReservationHold | null>;
  log: { warn(context: object, message: string): void };
}

/**
 * Passes on the table of a guest who claimed an offer and never booked (#14291). Nothing else
 * looks at a claimed hold when it ends: the offer's own expiry job skips offers that were claimed.
 */
export function createClaimedHoldWatch({ schedule, getHold, log }: ClaimedHoldWatchDeps) {
  async function schedulePass(hold: ReservationHold): Promise<void> {
    const endsAt = Date.parse(hold.expiresAt);
    await schedule(
      JOB_TYPES.HOLD_EXPIRY,
      { holdId: hold.id, venueId: hold.venueId },
      Math.max(0, endsAt - Date.now()) + AFTER_EXPIRY_MS,
      // One id per expiry: both schedulers ignore a second job under the running job's id.
      `${JOB_TYPES.HOLD_EXPIRY}_${hold.id}_${endsAt}`
    );
  }

  return {
    /** Never throws: the guest has their table either way. */
    async start(hold: ReservationHold): Promise<void> {
      try {
        await schedulePass(hold);
      } catch (err) {
        log.warn({ err, holdId: hold.id, venueId: hold.venueId }, "hold expiry not scheduled");
      }
    },
    /** A hold extended for payment is looked at again when the extension ends. */
    async check({ holdId }: HoldExpiryPayload): Promise<void> {
      const hold = await getHold(holdId);
      if (hold) await schedulePass(hold);
    },
  };
}
