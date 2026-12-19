/**
 * Called with the holds about to be deleted for running out, before the delete: the Stripe-aware
 * layer cancels any PaymentIntent a guest authorised for them (nothing is captured), ADR-040.
 * Wired at bootstrap, so `hold.ts` stays free of the payments port (and tests that replace
 * `hold.ts` wholesale never meet this registry).
 */
export type HoldExpiryHandler = (holds: { id: string; venueId: string }[]) => Promise<void>;

let handler: HoldExpiryHandler = async () => undefined;

export function setHoldExpiryHandler(next: HoldExpiryHandler): void {
  handler = next;
}

export function releaseExpiringHolds(holds: { id: string; venueId: string }[]): Promise<void> {
  return handler(holds);
}
