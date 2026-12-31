import type { PaymentsPort } from "../transitions/ports.js";
import { prisma } from "./database.js";
import { DepositConcurrentUpdateError, type DepositService } from "./deposit.js";
import type { HoldExpiryHandler } from "./hold-expiry.js";
import { StripeOperationError } from "./stripe.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Releasing the deposit of a hold that will never become a reservation (ADR-040): the hold
 * expired, or the re-check failed after the guest authorised. Manual capture means nothing was
 * ever charged, so releasing is cancelling the PaymentIntent.
 */
export interface HoldDepositVoider {
  /** Cancels a still-unlinked deposit's PaymentIntent. A deposit already on a reservation is left alone. */
  voidDeposit(depositId: string): Promise<void>;
  /** The {@link HoldExpiryHandler}: voids the deposit of each expiring hold, inside its venue. */
  onHoldsExpiring: HoldExpiryHandler;
}

interface HoldDepositVoiderDeps {
  deposits: Pick<DepositService, "getById" | "getByHoldId" | "refund">;
  payments: Pick<PaymentsPort, "cancelPaymentIntent"> &
    Partial<Pick<PaymentsPort, "cancelSetupIntent" | "retrievePaymentIntent">>;
  logger: { warn(details: object, msg: string): void };
}

function isAlreadySettledSetupIntentError(err: unknown): boolean {
  return (
    err instanceof StripeOperationError &&
    (err.code === "setup_intent_unexpected_state" || err.code === "resource_missing")
  );
}

const isMissingFromStripe = (err: unknown): boolean =>
  err instanceof StripeOperationError && err.code === "resource_missing";

async function isAlreadyCanceledPaymentIntentError(
  err: unknown,
  paymentIntentId: string,
  payments: HoldDepositVoiderDeps["payments"]
): Promise<boolean> {
  if (isMissingFromStripe(err)) return true;
  if (!(err instanceof StripeOperationError)) return false;
  if (err.code !== "payment_intent_unexpected_state" || !payments.retrievePaymentIntent) {
    return false;
  }
  const intent = await payments.retrievePaymentIntent(paymentIntentId);
  return intent.status === "canceled";
}

export function createHoldDepositVoider(deps: HoldDepositVoiderDeps): HoldDepositVoider {
  /** Cancels an intent; one that is already canceled or missing counts as done. */
  const cancelIntent = async (depositId: string, paymentIntentId: string): Promise<void> => {
    try {
      await deps.payments.cancelPaymentIntent(paymentIntentId, `${depositId}:void`);
    } catch (err) {
      if (!(await isAlreadyCanceledPaymentIntentError(err, paymentIntentId, deps.payments))) {
        throw err;
      }
      deps.logger.warn(
        { err, depositId, paymentIntentId },
        "hold payment intent already canceled or missing during void"
      );
    }
  };

  const voidDeposit = async (depositId: string): Promise<void> => {
    const deposit = await deps.deposits.getById(depositId);
    if (!deposit || deposit.reservationId !== null) return;

    if (deposit.status === "held") {
      // Authorised: refund() cancels the PaymentIntent (or releases a SetupIntent with zero charge)
      // and records the row as refunded. Guard reservationId === null so a concurrent confirmHold
      // linking this deposit to a reservation cannot have its PaymentIntent cancelled.
      try {
        await deps.deposits.refund(depositId, { onlyUnlinked: true });
      } catch (err) {
        if (err instanceof DepositConcurrentUpdateError) {
          const latest = await deps.deposits.getById(depositId);
          if (latest && latest.reservationId !== null) return;
        }
        throw err;
      }
      return;
    }
    if (deposit.status === "refunded" && deposit.stripePaymentIntentId) {
      // refund() marks the row before Stripe answers, and puts it back if Stripe refuses. The caller
      // may delete the hold next, which hides the row from that, so ask Stripe itself (#15308).
      const intent = await deps.payments
        .retrievePaymentIntent?.(deposit.stripePaymentIntentId)
        .catch((err: unknown) => {
          if (!isMissingFromStripe(err)) throw err;
          deps.logger.warn(
            { err, depositId, paymentIntentId: deposit.stripePaymentIntentId },
            "refunded hold payment intent missing in Stripe during void"
          );
          return null;
        });
      if (intent?.status === "requires_capture") {
        await cancelIntent(depositId, deposit.stripePaymentIntentId);
      }
      return;
    }
    if (deposit.status !== "pending") return;

    // Never authorised: cancel the intent so a late authorisation cannot land, then drop the row.
    // Treat already-canceled/missing intents (and already-succeeded SetupIntents) as voided so
    // an expired hold cannot stay pinned forever and starve cleanupExpired().
    if (deposit.stripePaymentIntentId) {
      await cancelIntent(depositId, deposit.stripePaymentIntentId);
    } else if (deposit.stripeSetupIntentId && deps.payments.cancelSetupIntent) {
      try {
        await deps.payments.cancelSetupIntent(deposit.stripeSetupIntentId, `${depositId}:void`);
      } catch (err) {
        if (!isAlreadySettledSetupIntentError(err)) throw err;
        deps.logger.warn(
          { err, depositId, setupIntentId: deposit.stripeSetupIntentId },
          "pending hold setup intent already settled or missing during void"
        );
      }
    }
    await prisma.deposit.deleteMany({
      where: { id: depositId, status: "pending", reservationId: null },
    });
  };

  const onHoldsExpiring: HoldExpiryHandler = async (holds) => {
    const released: string[] = [];
    for (const { id: holdId, venueId } of holds) {
      try {
        await runWithVenueContext(venueId, async () => {
          const deposit = await deps.deposits.getByHoldId(holdId);
          if (deposit) await voidDeposit(deposit.id);
        });
        released.push(holdId);
      } catch (err) {
        // One failing intent must not keep the others from being released. This hold is left out
        // of the result so its row survives: the deposit is visible only through it, and the next
        // sweep retries. The intent was never captured and lapses at Stripe (~7 days) regardless.
        deps.logger.warn(
          { err, holdId, venueId },
          "could not release the deposit of an expired hold"
        );
      }
    }
    return released;
  };

  return { voidDeposit, onHoldsExpiring };
}
