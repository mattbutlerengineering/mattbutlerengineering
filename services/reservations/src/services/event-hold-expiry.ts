import type { EventHoldExpiryPayload } from "../jobs/index.js";
import type { PaymentsPort } from "../transitions/ports.js";
import { prisma } from "./database.js";
import type { DepositService } from "./deposit.js";
import { onEventDepositHeld, releaseEventHold } from "./eventAccept.js";
import { StripeOperationError } from "./stripe.js";

export interface EventHoldExpiryDeps {
  payments: Pick<PaymentsPort, "cancelPaymentIntent" | "retrievePaymentIntent">;
  deposits: Pick<
    DepositService,
    "getByReservationId" | "markCaptured" | "refund" | "refundCaptured"
  >;
}

/** Makes sure an intent can never charge the guest, and reports how it ended. */
async function stopPayment(
  paymentIntentId: string,
  payments: EventHoldExpiryDeps["payments"]
): Promise<string> {
  const { status } = await payments.retrievePaymentIntent(paymentIntentId);
  if (status === "succeeded" || status === "canceled" || status === "processing") return status;
  try {
    return (await payments.cancelPaymentIntent(paymentIntentId)).status;
  } catch (error) {
    // Paid, or cancelled, between the two calls: Stripe's answer now is the one that counts.
    if (!(error instanceof StripeOperationError)) throw error;
    if (error.code !== "payment_intent_unexpected_state") throw error;
    return (await payments.retrievePaymentIntent(paymentIntentId)).status;
  }
}

/**
 * Runs once the time to pay for a Big Table event is over (#14341), inside its venue's context.
 * Stripe decides, not our own row: a payment made in time whose webhook is late still gets its
 * event. Otherwise the payment is stopped first, so the guest cannot be charged for tables that
 * are back on sale. A payment still going through fails the job, which looks again later; if it
 * outlasts the retries, the webhook settles it and another guest's accept can still free the hold.
 */
export async function expireEventHold(
  { venueId, eventId }: EventHoldExpiryPayload,
  deps: EventHoldExpiryDeps
): Promise<void> {
  // The deposit hangs on the event's lowest reservation id (see `holdTables`).
  const anchor = await prisma.reservation.findFirst({
    where: { venueId, eventId },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (!anchor) return;
  const deposit = await deps.deposits.getByReservationId(anchor.id);

  if (deposit?.status === "pending" && deposit.stripePaymentIntentId) {
    const intentId = deposit.stripePaymentIntentId;
    const status = await stopPayment(intentId, deps.payments);
    if (status === "succeeded") {
      await deps.deposits.markCaptured(deposit.id, intentId);
      await onEventDepositHeld(
        { id: deposit.id, reservationId: anchor.id, captured: true },
        deps.deposits
      );
      return;
    }
    if (status !== "canceled") {
      throw new Error(`Event deposit payment is still ${status}`);
    }
  }
  // Paid already: the webhook that recorded it also accepts the event, and retries until it does.
  if (deposit && deposit.status !== "pending") return;
  await releaseEventHold(venueId, eventId, "event_hold_expired");
}
