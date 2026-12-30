import { depositIn } from "@mbe/types";
import { StripeOperationError, type ChargeOffSessionOptions } from "./stripe.js";

/**
 * Deposit mandate enforcement for guest-agent holds (#13694).
 *
 * Card data never passes through this module or the MCP transport: a saved PaymentMethod is
 * referenced by Stripe id only, and a guest without one (or whose bank asks for 3DS) gets a hosted
 * checkout link instead.
 */
export interface GuestAgentDepositPorts {
  /** The guest's saved card, scoped to `venueId` (a customer saved at another venue never matches). */
  findSavedPaymentMethod(
    venueId: string,
    guestId: string
  ): Promise<{ customerId: string; paymentMethodId: string } | null>;
  chargeOffSession(options: ChargeOffSessionOptions): Promise<{ id: string; status: string }>;
  cancelPaymentIntent(paymentIntentId: string, idempotencyKey: string): Promise<void>;
  /** Hosted PaymentElement checkout for the hold, or null when none is configured. */
  checkoutUrl(venueId: string, holdId: string, sessionId: string): string | null;
}

export interface InitiateGuestAgentDepositInput {
  readonly venueId: string;
  readonly guestId: string;
  readonly holdId: string;
  readonly sessionId: string;
  /** Base deposit plus any table-upgrade fee. */
  readonly amountCents: number;
  readonly currency: string;
  readonly maxDepositCents: number;
}

export type GuestAgentDepositOutcome =
  | { readonly kind: "none" }
  | {
      readonly kind: "mandate_exceeded";
      readonly code: "DEPOSIT_EXCEEDED";
      readonly message: string;
    }
  | {
      readonly kind: "authorized";
      readonly paymentIntentId: string;
      readonly customerId: string;
      readonly paymentMethodId: string;
      readonly amountCents: number;
    }
  | {
      readonly kind: "checkout_required";
      readonly reason: "no_saved_payment_method" | "requires_action";
      readonly checkoutUrl: string;
    }
  | { readonly kind: "checkout_unavailable" };

/** Stripe error codes meaning the guest must authenticate or re-enter the card in the browser. */
const CHECKOUT_ERROR_CODES = new Set(["authentication_required", "card_declined"]);

export async function initiateGuestAgentDeposit(
  ports: GuestAgentDepositPorts,
  input: InitiateGuestAgentDepositInput
): Promise<GuestAgentDepositOutcome> {
  if (depositIn(input.currency, input.amountCents) <= 0) return { kind: "none" };

  // Mandate first: nothing below runs, and no Stripe call is made, above the cap.
  if (input.amountCents > input.maxDepositCents) {
    return {
      kind: "mandate_exceeded",
      code: "DEPOSIT_EXCEEDED",
      message: `Deposit ${input.amountCents} cents exceeds the token limit of ${input.maxDepositCents} cents.`,
    };
  }

  const keyBase = `guest-agent-hold-${input.holdId}`;
  const checkout = (
    reason: "no_saved_payment_method" | "requires_action"
  ): GuestAgentDepositOutcome => {
    const checkoutUrl = ports.checkoutUrl(input.venueId, input.holdId, input.sessionId);
    return checkoutUrl
      ? { kind: "checkout_required", reason, checkoutUrl }
      : { kind: "checkout_unavailable" };
  };

  const saved = await ports.findSavedPaymentMethod(input.venueId, input.guestId);
  if (!saved) return checkout("no_saved_payment_method");

  let charged: { id: string; status: string };
  try {
    charged = await ports.chargeOffSession({
      amountCents: input.amountCents,
      currency: input.currency,
      customerId: saved.customerId,
      paymentMethodId: saved.paymentMethodId,
      captureMethod: "manual",
      metadata: { holdId: input.holdId, source: "guest_agent" },
      idempotencyKey: `${keyBase}:deposit:${input.amountCents}`,
    });
  } catch (error) {
    if (
      error instanceof StripeOperationError &&
      error.code &&
      CHECKOUT_ERROR_CODES.has(error.code)
    ) {
      return checkout("requires_action");
    }
    throw error;
  }

  if (charged.status === "requires_capture") {
    return {
      kind: "authorized",
      paymentIntentId: charged.id,
      customerId: saved.customerId,
      paymentMethodId: saved.paymentMethodId,
      amountCents: input.amountCents,
    };
  }

  // Anything short of an authorization (3DS, processing, needs a new method): never leave a
  // payable intent behind for the hosted checkout to double up on.
  await ports.cancelPaymentIntent(charged.id, `${keyBase}:void`).catch(() => undefined);
  return checkout("requires_action");
}
