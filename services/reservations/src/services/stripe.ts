import type Stripe from "stripe";
import { takesDepositsIn } from "@mbe/types";
import {
  fromStripeAmount,
  ownRefundAmount,
  refundedAppAmount,
  toStripeAmount,
  toStripeRefund,
} from "./stripe-amount.js";

/**
 * Typed wrapper for Stripe errors, enriched with `isRetriable` so callers can
 * distinguish permanent failures (card declined, invalid request) from
 * transient ones (connection errors, rate limits) without string-matching
 * error messages.
 */
export class StripeOperationError extends Error {
  readonly isRetriable: boolean;
  readonly stripeType: string;
  /** Stripe's machine-readable error `code` (e.g. `amount_too_large`), when it sent one. */
  readonly code: string | undefined;
  override readonly cause: unknown;

  constructor(cause: unknown, stripeType: string, isRetriable: boolean) {
    const message = cause instanceof Error ? cause.message : String(cause);
    super(message);
    this.name = "StripeOperationError";
    this.cause = cause;
    this.stripeType = stripeType;
    const code = (cause as { code?: unknown } | null)?.code;
    this.code = typeof code === "string" ? code : undefined;
    this.isRetriable = isRetriable;
  }
}

/** Last line of defence: every new charge passes here, whatever its caller checked (#15104). */
function assertChargeable(currency: string): void {
  if (takesDepositsIn(currency)) return;
  throw new StripeOperationError(
    new Error(`Card payments are not available in ${currency.toUpperCase()}`),
    "StripeInvalidRequestError",
    false
  );
}

/** Stripe error types that are transient and safe to retry. */
export const RETRIABLE_STRIPE_TYPES = new Set(["StripeConnectionError", "StripeRateLimitError"]);

/**
 * Wraps a Stripe error in StripeOperationError with retriability metadata.
 * Non-Stripe errors are re-thrown unchanged.
 */
function wrapStripeError(err: unknown): never {
  if (err != null && typeof err === "object" && "type" in err) {
    const stripeType = String((err as { type: string }).type);
    const isRetriable = RETRIABLE_STRIPE_TYPES.has(stripeType);
    throw new StripeOperationError(err, stripeType, isRetriable);
  }
  throw err;
}

export interface CreatePaymentIntentOptions {
  amountCents: number;
  currency: string;
  customerId?: string;
  /** Absent for a deposit taken for a hold (ADR-040); the hold id then travels in `metadata`. */
  reservationId?: string;
  /**
   * Capture strategy for the PaymentIntent. Defaults to `"manual"` (authorize-only hold)
   * for standard table deposits; pass `"automatic"` for immediate capture (e.g. Big Table
   * event deposits booked weeks ahead that would otherwise hit Stripe's 7-day auth expiry).
   */
  captureMethod?: "manual" | "automatic";
  metadata?: Record<string, string>;
  /**
   * Idempotency key for the create call. Passing a stable key makes a
   * lost-response retry safe — Stripe returns the original PaymentIntent
   * instead of minting a second (duplicate card hold).
   */
  idempotencyKey?: string;
}

export interface PaymentIntentResult {
  id: string;
  status: string;
  clientSecret: string | null;
}

export interface CreateSetupIntentOptions {
  /** Stripe customer id that owns the saved payment method for off-session charges. */
  customerId: string;
  /** Absent for a deposit taken for a hold (ADR-040); the hold id then travels in `metadata`. */
  reservationId?: string;
  metadata?: Record<string, string>;
  /**
   * Stable idempotency key (`hold-<holdId>:setupIntent` or `<reservationId>:setupIntent`)
   * so retries reuse the same SetupIntent instead of minting duplicates.
   */
  idempotencyKey?: string;
}

export interface SetupIntentResult {
  id: string;
  status: string;
  clientSecret: string | null;
  paymentMethodId: string | null;
}

export interface ChargeOffSessionOptions {
  amountCents: number;
  currency: string;
  customerId: string;
  paymentMethodId: string;
  reservationId?: string;
  /** `"manual"` authorizes only (deposit hold); defaults to Stripe's immediate capture. */
  captureMethod?: "manual" | "automatic";
  metadata?: Record<string, string>;
  /** Deterministic idempotency key so retries never double-charge off-session. */
  idempotencyKey?: string;
}

export interface CreateCustomerOptions {
  email?: string;
  name?: string;
  metadata?: Record<string, string>;
  /**
   * Idempotency key for the create call. Passing a stable key makes a
   * lost-response retry safe — Stripe returns the original customer instead
   * of minting a duplicate, which would otherwise defeat the PaymentIntent
   * idempotency key on the guest booking path.
   */
  idempotencyKey?: string;
}

export interface CustomerResult {
  id: string;
  email: string | null;
  name: string | null;
}

/**
 * Adapter around the Stripe SDK.
 * All Stripe API calls go through this class so tests can mock it cleanly.
 */
/**
 * Which flow issued a refund on a deposit's charge. The tag is how a retry
 * finds ITS OWN refund among the charge's refunds: `refundPartial` for the
 * cancellation fee-split leg, `closureRefund` for the venue-closure refund of
 * a captured deposit.
 */
export type DepositRefundLeg = "refundPartial" | "closureRefund";

/**
 * Per-attempt Stripe timeout. The SDK default is 80s, longer than the 60s job
 * lease, so a slow call could let a second worker claim the same job (#15644).
 * The SDK retries network failures, so the whole call takes up to
 * (retries + 1) x timeout: 3 x 15s stays under the lease.
 */
const STRIPE_CLIENT_TIMEOUT_MS = 15_000;
const STRIPE_MAX_NETWORK_RETRIES = 2;

export class StripeService {
  private readonly apiKey: string;
  private stripePromise: Promise<Stripe> | null = null;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  /**
   * Lazily imports and constructs the Stripe SDK client on first payment call
   * so building the Fastify app (or importing `StripeOperationError`) never
   * loads the Stripe SDK eagerly.
   */
  private getClient(): Promise<Stripe> {
    if (!this.stripePromise) {
      this.stripePromise = import("stripe")
        .then(
          ({ default: StripeCtor }) =>
            new StripeCtor(this.apiKey, {
              timeout: STRIPE_CLIENT_TIMEOUT_MS,
              maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES,
            })
        )
        .catch((err) => {
          this.stripePromise = null;
          throw err;
        });
    }
    return this.stripePromise;
  }

  /**
   * Creates a Stripe PaymentIntent (manual authorize-only hold by default, or
   * immediate automatic capture when `captureMethod: "automatic"` is requested).
   */
  async createPaymentIntent(options: CreatePaymentIntentOptions): Promise<PaymentIntentResult> {
    assertChargeable(options.currency);
    const params: Stripe.PaymentIntentCreateParams = {
      amount: toStripeAmount(options.amountCents, options.currency),
      currency: options.currency,
      capture_method: options.captureMethod ?? "manual",
      // PaymentStep and ProposalAccept confirm inline with `redirect: "if_required"` and no
      // return_url; Stripe API >= 2023-08-16 rejects confirmation unless redirects are disabled.
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: {
        ...(options.reservationId ? { reservationId: options.reservationId } : {}),
        ...options.metadata,
      },
    };

    if (options.customerId) {
      params.customer = options.customerId;
    }

    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.create(
        params,
        options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined
      );

      return {
        id: intent.id,
        status: intent.status,
        clientSecret: intent.client_secret,
      };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Creates a Stripe SetupIntent (`usage: "off_session"`) attached to a Stripe customer
   * so advance bookings (>6 days out) save a payment method instead of creating a
   * manual-capture hold that expires after ~7 days (#12870).
   */
  async createSetupIntent(options: CreateSetupIntentOptions): Promise<SetupIntentResult> {
    const params: Stripe.SetupIntentCreateParams = {
      customer: options.customerId,
      usage: "off_session",
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: {
        ...(options.reservationId ? { reservationId: options.reservationId } : {}),
        ...options.metadata,
      },
    };

    try {
      const stripe = await this.getClient();
      const intent = await stripe.setupIntents.create(
        params,
        options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined
      );

      const paymentMethodId =
        typeof intent.payment_method === "string"
          ? intent.payment_method
          : (intent.payment_method?.id ?? null);

      return {
        id: intent.id,
        status: intent.status,
        clientSecret: intent.client_secret,
        paymentMethodId,
      };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Cancels an unconfirmed SetupIntent (e.g. when a hold expires or is released before setup completes).
   */
  async cancelSetupIntent(
    setupIntentId: string,
    idempotencyKey?: string
  ): Promise<{ id: string; status: string }> {
    try {
      const stripe = await this.getClient();
      const intent = await stripe.setupIntents.cancel(
        setupIntentId,
        undefined,
        idempotencyKey ? { idempotencyKey } : undefined
      );
      return { id: intent.id, status: intent.status };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Charges a previously saved off-session payment method for a late-cancellation
   * or no-show fee (#12870). Uses `off_session: true, confirm: true` with a
   * deterministic idempotency key so retries never double-charge.
   */
  async chargeOffSession(options: ChargeOffSessionOptions): Promise<PaymentIntentResult> {
    assertChargeable(options.currency);
    const params: Stripe.PaymentIntentCreateParams = {
      amount: toStripeAmount(options.amountCents, options.currency),
      currency: options.currency,
      customer: options.customerId,
      payment_method: options.paymentMethodId,
      off_session: true,
      confirm: true,
      ...(options.captureMethod ? { capture_method: options.captureMethod } : {}),
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: {
        ...(options.reservationId ? { reservationId: options.reservationId } : {}),
        ...options.metadata,
      },
    };

    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.create(
        params,
        options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined
      );

      return {
        id: intent.id,
        status: intent.status,
        clientSecret: intent.client_secret,
      };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Captures a previously authorized PaymentIntent (authorize → charge).
   * An optional idempotency key makes safe retries — Stripe returns the
   * original result instead of double-charging. With `amountCents`, only that much is charged and
   * Stripe releases the rest of the hold.
   */
  async capturePaymentIntent(
    paymentIntentId: string,
    idempotencyKey?: string,
    amountCents?: number
  ): Promise<{ id: string; status: string }> {
    try {
      const stripe = await this.getClient();
      // A partial amount has to be scaled, and only the intent knows its currency.
      const params =
        amountCents === undefined
          ? undefined
          : {
              amount_to_capture: toStripeAmount(
                amountCents,
                (await stripe.paymentIntents.retrieve(paymentIntentId))?.currency
              ),
            };
      const intent = await stripe.paymentIntents.capture(
        paymentIntentId,
        params,
        idempotencyKey ? { idempotencyKey } : undefined
      );
      return { id: intent.id, status: intent.status };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Cancels a PaymentIntent (releases the authorization hold).
   * An optional idempotency key makes safe retries — Stripe returns the
   * original result instead of erroring on an already-cancelled intent.
   */
  async cancelPaymentIntent(
    paymentIntentId: string,
    idempotencyKey?: string
  ): Promise<{ id: string; status: string }> {
    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.cancel(
        paymentIntentId,
        undefined,
        idempotencyKey ? { idempotencyKey } : undefined
      );
      return { id: intent.id, status: intent.status };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Creates a partial refund on a captured charge associated with a PaymentIntent.
   * Used for late cancellation: capture the hold then refund the un-charged portion.
   * An optional idempotency key makes safe retries — Stripe returns the original
   * refund instead of issuing a duplicate.
   */
  async createPartialRefund(
    paymentIntentId: string,
    refundAmountCents: number,
    depositId: string,
    idempotencyKey?: string,
    leg: DepositRefundLeg = "refundPartial"
  ): Promise<{ id: string; status: string; amount: number }> {
    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge"],
      });
      const charge = intent.latest_charge;
      const chargeId = typeof charge === "string" ? charge : (charge?.id ?? null);

      if (!chargeId) {
        throw new Error(
          `PaymentIntent ${paymentIntentId} has no associated charge for partial refund`
        );
      }

      const refund = await stripe.refunds.create(
        {
          charge: chargeId,
          amount:
            charge && typeof charge !== "string"
              ? toStripeRefund(refundAmountCents, intent.currency, charge)
              : toStripeAmount(refundAmountCents, intent.currency),
          // Tags this refund as OURS so a retry can find it specifically via
          // findDepositRefund, rather than reading the charge's aggregate
          // amount_refunded — which includes unrelated refunds (#5722 MED-2).
          metadata: { depositId, leg },
        },
        idempotencyKey ? { idempotencyKey } : undefined
      );

      return {
        id: refund.id,
        status: refund.status ?? "unknown",
        amount: ownRefundAmount(refund.amount, intent.currency),
      };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Retrieves the current state of a PaymentIntent from Stripe. Used to
   * verify ground truth after an ambiguous capture error (a retriable
   * connection/rate-limit failure, or an unrecognized error) where the
   * request may have reached Stripe and succeeded even though the response
   * was lost.
   */
  async retrievePaymentIntent(paymentIntentId: string): Promise<{ id: string; status: string }> {
    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
      return { id: intent.id, status: intent.status };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Stripe's own totals on the PaymentIntent's charge, in minor units:
   * `amount_captured` (a dashboard capture can be less than the authorization)
   * and `amount_refunded`. The refunded total counts succeeded and pending
   * refunds and drops failed ones, so unlike the webhook-fed
   * `postCaptureRefundCents` (which only ever grows) it never counts money that
   * did not reach the guest (#7790).
   */
  async getChargeAmounts(
    paymentIntentId: string
  ): Promise<{ capturedCents: number; refundedCents: number }> {
    try {
      const stripe = await this.getClient();
      const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge"],
      });
      const charge = intent.latest_charge;
      if (charge == null || typeof charge === "string") {
        throw new Error(`PaymentIntent ${paymentIntentId} has no charge to read amounts from`);
      }
      const capturedCents = fromStripeAmount(charge.amount_captured, charge.currency);
      // The two round differently, so a fractional capture refunded in full would look owed.
      const refundedCents =
        charge.amount_refunded >= charge.amount_captured
          ? capturedCents
          : refundedAppAmount(charge.amount_refunded, charge.currency);
      return { capturedCents, refundedCents };
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * How many of OUR refunds of `leg` ended `failed` or `canceled`. A retry whose
   * earlier refund failed owes the same amount, so its idempotency key must
   * change or Stripe replays the cached (now failed) response.
   */
  async countFailedDepositRefunds(
    paymentIntentId: string,
    depositId: string,
    leg: DepositRefundLeg
  ): Promise<number> {
    try {
      const stripe = await this.getClient();
      const refunds = await stripe.refunds.list({
        payment_intent: paymentIntentId,
        limit: 100,
      });
      return refunds.data.filter(
        (refund) =>
          refund.metadata?.depositId === depositId &&
          refund.metadata?.leg === leg &&
          (refund.status === "failed" || refund.status === "canceled")
      ).length;
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Finds OUR tagged partial refund (metadata `{ depositId, leg:
   * "refundPartial" }`, set by {@link createPartialRefund}) among all
   * refunds issued for a PaymentIntent, if one exists. Ground truth for
   * `refundPartial`'s retry guard: past Stripe's idempotency-key TTL (~24h) a
   * replayed refund call can no longer rely on the key returning a cached
   * response, so whether OUR refund already went out must be checked
   * directly. This replaces a prior implementation that read the charge's
   * aggregate `amount_refunded` — a total across ALL refunds regardless of
   * origin, so an unrelated (e.g. manually issued, dashboard) refund on the
   * same charge could either mask ours (a smaller unrelated refund still
   * looks "not yet fully refunded", triggering an over-refund) or falsely
   * satisfy it (a larger unrelated refund reads as "already refunded",
   * silently skipping ours) (#5722 MED-2).
   *
   * Only counts a tagged refund whose own `status` is `succeeded`, `pending`,
   * or `requires_action` — a `failed`/`canceled` refund never actually paid
   * the guest back despite carrying our metadata, so it must not be
   * mistaken for "already sent" (#5722 R5 LOW-1).
   */
  async findDepositRefund(
    paymentIntentId: string,
    depositId: string,
    leg: DepositRefundLeg = "refundPartial"
  ): Promise<{ id: string; amount: number } | null> {
    try {
      const stripe = await this.getClient();
      const refunds = await stripe.refunds.list({
        payment_intent: paymentIntentId,
        limit: 100,
      });
      const ours = refunds.data.find(
        (refund) =>
          refund.metadata?.depositId === depositId &&
          refund.metadata?.leg === leg &&
          (refund.status === "succeeded" ||
            refund.status === "pending" ||
            refund.status === "requires_action")
      );
      return ours ? { id: ours.id, amount: ownRefundAmount(ours.amount, ours.currency) } : null;
    } catch (err) {
      wrapStripeError(err);
    }
  }

  /**
   * Creates a new Stripe customer linked to a guest.
   */
  async createCustomer(options: CreateCustomerOptions): Promise<CustomerResult> {
    const params: Stripe.CustomerCreateParams = {
      metadata: options.metadata,
    };

    if (options.email) {
      params.email = options.email;
    }
    if (options.name) {
      params.name = options.name;
    }

    try {
      const stripe = await this.getClient();
      const customer = await stripe.customers.create(
        params,
        options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined
      );

      return {
        id: customer.id,
        email: typeof customer.email === "string" ? customer.email : null,
        name: typeof customer.name === "string" ? customer.name : null,
      };
    } catch (err) {
      wrapStripeError(err);
    }
  }
}
