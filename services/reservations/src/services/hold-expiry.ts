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

/** How long a hold lasts from the moment its guest starts paying: the one extension (ADR-040). */
export const PAYMENT_HOLD_MINUTES = 10;
