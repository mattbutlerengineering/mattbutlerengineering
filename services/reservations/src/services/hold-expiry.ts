/**
 * Called with the holds about to be deleted for running out, before the delete: the Stripe-aware
 * layer cancels any PaymentIntent a guest authorised for them (nothing is captured), ADR-040.
 * Resolves with the ids whose release succeeded: only those holds may be deleted, because a
 * deposit is visible to its venue only through its hold row.
 * Wired at bootstrap, so `hold.ts` stays free of the payments port (and tests that replace
 * `hold.ts` wholesale never meet this registry).
 */
export type HoldExpiryHandler = (holds: { id: string; venueId: string }[]) => Promise<string[]>;

let handler: HoldExpiryHandler = async (holds) => holds.map((hold) => hold.id);

export function setHoldExpiryHandler(next: HoldExpiryHandler): void {
  handler = next;
}

export function releaseExpiringHolds(holds: { id: string; venueId: string }[]): Promise<string[]> {
  return handler(holds);
}

/**
 * Called after holds are released or deleted on expiry so listeners (such as
 * reservation time upgrades, #13121) can evaluate the newly opened slots.
 * Kept in this registry so `hold.ts` and hold routes stay free of circular
 * imports and tests that replace `hold.ts` wholesale never meet the matcher.
 */
export interface ReleasedHoldOpening {
  readonly id: string;
  readonly venueId: string;
  readonly serviceDate: string;
  readonly startTime: Date;
  readonly endTime: Date;
  readonly tableId: string;
  readonly source: "hold_release" | "hold_expiry";
  readonly occurredAt: Date;
}

export type HoldReleasedHandler = (holds: ReleasedHoldOpening[]) => Promise<void>;

let releasedHandler: HoldReleasedHandler = async () => {};

export function setHoldReleasedHandler(next: HoldReleasedHandler): void {
  releasedHandler = next;
}

export function notifyHoldsReleased(holds: ReleasedHoldOpening[]): Promise<void> {
  if (holds.length === 0) return Promise.resolve();
  return releasedHandler(holds);
}

/** How long a hold lasts from the moment its guest starts paying: the one extension (ADR-040). */
export const PAYMENT_HOLD_MINUTES = 10;
