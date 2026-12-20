import type { PaymentsPort } from "../transitions/ports.js";
import { prisma } from "./database.js";
import type { DepositService } from "./deposit.js";
import type { HoldExpiryHandler } from "./hold-expiry.js";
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
    Partial<Pick<PaymentsPort, "cancelSetupIntent">>;
  logger: { warn(details: object, msg: string): void };
}

export function createHoldDepositVoider(deps: HoldDepositVoiderDeps): HoldDepositVoider {
  const voidDeposit = async (depositId: string): Promise<void> => {
    const deposit = await deps.deposits.getById(depositId);
    if (!deposit || deposit.reservationId !== null) return;

    if (deposit.status === "held") {
      // Authorised: refund() cancels the PaymentIntent (or releases a SetupIntent with zero charge)
      // and records the row as refunded.
      await deps.deposits.refund(depositId);
      return;
    }
    if (deposit.status !== "pending") return;

    // Never authorised: cancel the intent so a late authorisation cannot land, then drop the row.
    if (deposit.stripePaymentIntentId) {
      await deps.payments.cancelPaymentIntent(deposit.stripePaymentIntentId, `${depositId}:void`);
    } else if (deposit.stripeSetupIntentId && deps.payments.cancelSetupIntent) {
      await deps.payments.cancelSetupIntent(deposit.stripeSetupIntentId, `${depositId}:void`);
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
