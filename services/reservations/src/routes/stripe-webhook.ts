import type { FastifyPluginAsync } from "fastify";
import type Stripe from "stripe";
import { createProblemDetails } from "@mbe/types";
import { ownRefundAmount, refundedAppAmount } from "../services/stripe-amount.js";
import type { DepositService } from "../services/deposit.js";
import type { PaymentsPort } from "../transitions/ports.js";
import type { DomainServices } from "../services/domain-services.js";
import { createRawBodyCaptureHook } from "../middleware/raw-body-capture.js";
import { WebhookEventRouter } from "./webhook-event-router.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { markDoneRefundFailed } from "../services/closure-refund-store.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import { onEventDepositFailed, onEventDepositHeld } from "../services/eventAccept.js";

/**
 * Narrow logger shape `onChargeRefunded` needs — satisfied by
 * `FastifyBaseLogger`. Defaults to a no-op so importing this module never
 * requires a logger to exist yet (module load order, unit tests); `app.ts`
 * wires the real fastify/pino logger in at bootstrap via
 * {@link setStripeWebhookLogger}, mirroring `rls-context-mode.ts`'s
 * tripwire-logger pattern.
 */
export interface StripeWebhookLogger {
  info(details: object, msg: string): void;
  warn(details: object, msg: string): void;
}

let logger: StripeWebhookLogger = { info: () => undefined, warn: () => undefined };

/** Wires the service's real logger in — called once at app bootstrap. */
export function setStripeWebhookLogger(next: StripeWebhookLogger): void {
  logger = next;
}

/**
 * Stripe webhook endpoint.
 * Handles: payment_intent.succeeded, payment_intent.amount_capturable_updated,
 * payment_intent.canceled, charge.refunded, charge.refund.updated
 *
 * Signature verification requires the exact bytes Stripe sent. The plugin's
 * preParsing hook (see createRawBodyCaptureHook) captures them into
 * request.rawBody before Fastify's JSON body parser runs, scoped to this
 * route via fastify.register encapsulation.
 */

/**
 * Resolves the venue owning the deposit addressed by `paymentIntentId`
 * (ADR-026 §3.3 item 4) through the SECURITY DEFINER `app_resolve_venue_id`
 * — never an unscoped `deposits`/`reservations` read — and runs `work`
 * inside that venue's RLS context.
 *
 * A NULL resolution (no deposit carries this PaymentIntent id, or more than
 * one does — `stripe_payment_intent_id` is indexed, not unique) means deny:
 * `work` is never called, matching every caller's own pre-existing
 * "no deposit found" no-op rather than surfacing as a 500 Stripe would retry
 * forever. Logged at `warn` (not `info`) so the no-op is observable without
 * becoming a 500 — an event that never resolves would otherwise be silent.
 */
async function withDepositVenueContext(
  paymentIntentId: string,
  eventType: string,
  work: () => Promise<void>
): Promise<void> {
  const venueId = await resolveVenueId("payment_intent", paymentIntentId);
  if (!venueId) {
    logger.warn(
      { paymentIntentId, eventType },
      "webhook PaymentIntent did not resolve to exactly one venue; no-op"
    );
    return;
  }
  await runWithVenueContext(venueId, work);
}

/**
 * Resolves the venue owning the SetupIntent-backed deposit addressed by
 * `setupIntentId` through `app_resolve_venue_id('setup_intent', ...)` and runs
 * `work` inside that venue's RLS context (#12870).
 */
async function withSetupIntentVenueContext(
  setupIntentId: string,
  eventType: string,
  work: () => Promise<void>
): Promise<void> {
  const venueId = await resolveVenueId("setup_intent", setupIntentId);
  if (!venueId) {
    logger.warn(
      { setupIntentId, eventType },
      "webhook SetupIntent did not resolve to exactly one venue; no-op"
    );
    return;
  }
  await runWithVenueContext(venueId, work);
}

/**
 * Shared pending -> held transition for both webhook events that can signal
 * a successful authorization (see callers below). hold() itself is a CAS
 * (updateMany guarded on status = "pending"), so a concurrent retry of the
 * same event that also passes the `pending` check safely no-ops (returns
 * false) instead of double-transitioning — nothing further to do here either
 * way, so the boolean is intentionally unused.
 */
/** What the webhook handlers move money through — injected from buildApp. */
interface WebhookDeps {
  deposits: DepositService;
  payments: PaymentsPort;
  holds: Pick<DomainServices["holdService"], "getById">;
}

async function holdIfPending(
  paymentIntentId: string,
  eventType: string,
  deps: WebhookDeps
): Promise<void> {
  await withDepositVenueContext(paymentIntentId, eventType, async () => {
    const deposit = await deps.deposits.getByPaymentIntentId(paymentIntentId);

    if (!deposit) {
      return;
    }

    // A deposit taken for a hold, before its booking confirms (ADR-040): the guest's client call
    // makes the reservation. An authorisation that lands after the hold ran out is voided, not
    // held: reading an expired hold cancels its intent and answers null (nothing is captured).
    if (deposit.holdId !== null && deposit.reservationId === null) {
      if ((await deps.holds.getById(deposit.holdId)) === null) return;
      if (deposit.status === "pending") await deps.deposits.hold(deposit.id, paymentIntentId);
      return;
    }
    if (deposit.reservationId === null) return;

    if (deposit.status === "pending") {
      await deps.deposits.hold(deposit.id, paymentIntentId);
    }
    // A Big Table event's deposit (#11814): the proposal is accepted only once it is held. Runs on
    // every delivery (finalize is idempotent), so a webhook that landed before the redirect and
    // one that lands after reach the same state.
    if (deposit.status === "pending" || deposit.status === "held") {
      await onEventDepositHeld(
        { id: deposit.id, reservationId: deposit.reservationId },
        deps.deposits
      );
    }
  });
}

async function captureIfPending(
  paymentIntentId: string,
  eventType: string,
  deps: WebhookDeps
): Promise<void> {
  await withDepositVenueContext(paymentIntentId, eventType, async () => {
    const deposit = await deps.deposits.getByPaymentIntentId(paymentIntentId);

    if (!deposit || deposit.reservationId === null) {
      return;
    }

    if (deposit.status === "pending" || deposit.status === "held") {
      await deps.deposits.markCaptured(deposit.id, paymentIntentId);
    }

    if (deposit.status === "pending" || deposit.status === "held" || deposit.status === "applied") {
      await onEventDepositHeld(
        { id: deposit.id, reservationId: deposit.reservationId, captured: true },
        deps.deposits
      );
    }
  });
}

async function onPaymentIntentSucceeded(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const paymentIntent = event.data.object as Stripe.PaymentIntent;
  if (paymentIntent.capture_method === "automatic") {
    await captureIfPending(paymentIntent.id, event.type, deps);
    return;
  }
  await holdIfPending(paymentIntent.id, event.type, deps);
}

/**
 * Deposits use `capture_method: "manual"` (an authorize-only hold), so a
 * successful authorization fires `amount_capturable_updated`, not
 * `payment_intent.succeeded` — that event only fires later, when the hold is
 * captured. Without this handler a deposit never leaves `pending` (#5719).
 */
async function onPaymentIntentAmountCapturableUpdated(
  event: Stripe.Event,
  deps: WebhookDeps
): Promise<void> {
  const paymentIntent = event.data.object as Stripe.PaymentIntent;
  await holdIfPending(paymentIntent.id, event.type, deps);
}

async function onPaymentIntentCanceled(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const paymentIntent = event.data.object as Stripe.PaymentIntent;
  const paymentIntentId = paymentIntent.id;

  await withDepositVenueContext(paymentIntentId, event.type, async () => {
    const deposit = await deps.deposits.getByPaymentIntentId(paymentIntentId);

    if (!deposit) return;

    // If pending, can't directly transition (no transition pending → uncollectable/refunded).
    // A cancelled intent can never be paid: free a Big Table event's tables (#11814). A declined
    // card (`payment_failed`) is NOT handled: the same intent stays retryable.
    if (deposit.status === "pending" && deposit.reservationId !== null) {
      await onEventDepositFailed({ reservationId: deposit.reservationId });
    }
    if (deposit.status !== "held") return;

    // Stripe's `cancellation_reason` is the only reliable signal for WHY this
    // intent was canceled. A human- or API-chosen reason (null/unset, which is
    // what OUR OWN cancelPaymentIntent call sends, or a dashboard/API cancel:
    // `requested_by_customer`, `duplicate`, `fraudulent`, `abandoned`) is a
    // deliberate release, not a dead authorization, and must be labeled
    // `refunded` via the same path a staff-initiated refund uses (#5725
    // MEDIUM-3). The null case is what OUR OWN refund() sends. When refund()'s
    // own cancel call errors, `_reconcileCancelFailure` keeps `refunded` only if
    // it retrieves `canceled`; otherwise it rolls back to `held` (#5753). If
    // Stripe did cancel after all and this webhook already no-op'd against the
    // interim `refunded` row, the row sits at `held` against a canceled intent
    // until the next action settles it: refund() retrieves `canceled` and keeps
    // `refunded`, and forfeit/apply write it off as `uncollectable`.
    //
    // Every OTHER reason — `automatic`, `expired`, and the Stripe-internal
    // `failed_invoice`/`void_invoice`, plus any reason a future SDK adds — means
    // Stripe canceled the intent with nobody here deciding anything. That is the
    // same "authorization died before we could act" condition the
    // no-show/forfeit capture-failure path already lands on `uncollectable` for
    // (#5725 item 3). Inverting the test this way fails toward `uncollectable`
    // (money NOT collected, NOT returned by us) rather than falsely claiming a
    // refund. No Stripe call is made either way — the intent is already canceled.
    if (isDeliberateCancellation(paymentIntent.cancellation_reason)) {
      await deps.deposits.refund(deposit.id, { skipStripeCancel: true });
    } else {
      await deps.deposits.expireAuthorization(deposit.id);
    }
  });
}

// Cancellation reasons a person (staff, the dashboard) or our own API call
// chose. Anything not listed here is treated as a Stripe-internal cancel.
const DELIBERATE_CANCELLATION_REASONS: ReadonlySet<string> = new Set([
  "requested_by_customer",
  "duplicate",
  "fraudulent",
  "abandoned",
]);

function isDeliberateCancellation(reason: Stripe.PaymentIntent.CancellationReason | null): boolean {
  return reason === null || DELIBERATE_CANCELLATION_REASONS.has(reason);
}

async function onChargeRefunded(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const charge = event.data.object as Stripe.Charge;
  // charge.payment_intent is the PaymentIntent ID (string) or a full PaymentIntent object
  const paymentIntentId =
    typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;

  if (!paymentIntentId) return;

  await withDepositVenueContext(paymentIntentId, event.type, async () => {
    const deposit = await deps.deposits.getByPaymentIntentId(paymentIntentId);

    if (!deposit) return;

    // Only transition if currently held AND the event is not explicitly a partial refund.
    if (deposit.status === "held") {
      const isPartialRefund =
        charge.refunded === false ||
        (typeof charge.amount === "number" &&
          charge.amount > 0 &&
          typeof charge.amount_refunded === "number" &&
          charge.amount_refunded < charge.amount);
      if (isPartialRefund) {
        logger.warn(
          {
            depositId: deposit.id,
            paymentIntentId,
            amount: charge.amount,
            amountRefunded: charge.amount_refunded,
          },
          "partial charge.refunded received for a held deposit; skipping full refunded transition"
        );
        return;
      }
      logger.info(
        { depositId: deposit.id, paymentIntentId },
        "charge.refunded received for a held deposit; refunding"
      );
      // Only a live authorization (`requires_capture`) has anything to cancel.
      // A dashboard refund can follow an already-canceled intent, and a held
      // row whose intent `succeeded` was captured and then refunded. Calling
      // cancelPaymentIntent in either case fails, refund() then rolls back and
      // throws (#5753), and Stripe would retry this webhook forever on the 500
      // (#5719 LOW).
      const intent = await deps.payments.retrievePaymentIntent(paymentIntentId);
      await deps.deposits.refund(deposit.id, {
        skipStripeCancel: intent.status !== "requires_capture",
      });
      return;
    }

    // A refund issued through the Stripe dashboard AFTER our own capture
    // (applied/forfeited/partial_refunded) never touched the DB before this —
    // the deposit kept reporting stale money-collected state after the guest
    // was actually made whole. Reconcile against Stripe's own cumulative
    // `amount_refunded` on the charge; this never re-transitions `status` or
    // calls Stripe (the refund already happened) — it's an annotation on an
    // already-terminal row (#5725 item 2).
    if (
      deposit.status === "applied" ||
      deposit.status === "forfeited" ||
      deposit.status === "partial_refunded"
    ) {
      logger.info(
        { depositId: deposit.id, paymentIntentId, amountRefunded: charge.amount_refunded },
        "charge.refunded received for a captured deposit; reconciling post-capture refund"
      );
      // An old event still counts a refund that failed since. Once that money was paid another way,
      // only Stripe's current total can be added to it (#15136).
      const refundedCents = deposit.refundSettledCents
        ? (await deps.payments.getChargeAmounts(paymentIntentId)).refundedCents
        : refundedAppAmount(charge.amount_refunded, charge.currency);
      const recorded = await deps.deposits.recordPostCaptureRefund(deposit.id, refundedCents);
      // Staff may have paid back a failed refund by hand (#15129).
      if (recorded.refundOwedCents) await deps.deposits.refreshRefundOwed(deposit.id);
    }
  });
}

/**
 * A refund Stripe accepted can still fail or be canceled afterwards. Only our own refunds count.
 * One made by a cancellation, a no-show or a lost event is recorded on the deposit as still owed
 * (#15129). A closure refund is recorded `done` once accepted (#7794); its outcome returns to `failed` so Manager Retry re-runs it (the failed-count
 * idempotency key then makes a fresh refund).
 */
async function onChargeRefundUpdated(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const refund = event.data.object as Stripe.Refund;
  if (refund.status !== "failed" && refund.status !== "canceled") return;
  const depositId = refund.metadata?.depositId;
  const leg = refund.metadata?.leg;
  if ((leg !== "closureRefund" && leg !== "refundPartial") || !depositId) return;
  const paymentIntentId =
    typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  if (!paymentIntentId) return;

  await withDepositVenueContext(paymentIntentId, event.type, async () => {
    const deposit = await deps.deposits.getByPaymentIntentId(paymentIntentId);
    if (!deposit || deposit.id !== depositId) return;
    if (leg === "refundPartial") {
      logger.info(
        { depositId, paymentIntentId, refundId: refund.id, status: refund.status },
        "deposit refund failed at Stripe; recording what the guest is still owed"
      );
      await deps.deposits.refreshRefundOwed(
        depositId,
        ownRefundAmount(refund.amount, refund.currency)
      );
      return;
    }
    logger.info(
      { depositId, paymentIntentId, refundId: refund.id, status: refund.status },
      "closure refund failed at Stripe; marking its outcome failed"
    );
    // A newer live closure refund (a retry after this one failed) means this event is stale:
    // the outcome's `done` belongs to the newer refund, so leave it alone.
    const live = await deps.payments.findDepositRefund(paymentIntentId, depositId, "closureRefund");
    if (live && live.id !== refund.id) return;
    if (deposit.reservationId === null) return;
    const result = await markDoneRefundFailed(deposit.reservationId);
    // Still `pending`: the job is between createPartialRefund and recording `done`. Throw so
    // the route answers 500 and Stripe redelivers (it stops after ~3 days), by which time
    // the outcome is `done` and the redelivery flips it.
    if (result === "pending") {
      throw new Error(`closure refund ${refund.id} failed before its outcome was recorded done`);
    }
  });
}

/**
 * A declined card. Nothing changes: the deposit stays `pending` on the same intent, so the guest
 * retries on the hold while it lasts, and a hold that runs out is released by its expiry
 * (ADR-040). Registered so the event is acknowledged on purpose, not as an unknown type.
 */
async function onPaymentIntentPaymentFailed(event: Stripe.Event): Promise<void> {
  const paymentIntent = event.data.object as Stripe.PaymentIntent;
  logger.info(
    { paymentIntentId: paymentIntent.id },
    "payment failed; the deposit stays pending for a retry"
  );
}

/**
 * Advance bookings (>6 days out) save a payment method off-session via SetupIntent (#12870).
 * Transitions the deposit `pending` → `held` and records `stripePaymentMethodId` via
 * atomic CAS, so concurrent/duplicate deliveries safely no-op.
 */
async function onSetupIntentSucceeded(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const setupIntent = event.data.object as Stripe.SetupIntent;
  const paymentMethodId =
    typeof setupIntent.payment_method === "string"
      ? setupIntent.payment_method
      : (setupIntent.payment_method?.id ?? null);
  const customerId =
    typeof setupIntent.customer === "string"
      ? setupIntent.customer
      : (setupIntent.customer?.id ?? undefined);

  if (!paymentMethodId) {
    logger.warn(
      { setupIntentId: setupIntent.id, eventType: event.type },
      "setup_intent.succeeded missing payment_method; no-op"
    );
    return;
  }

  await withSetupIntentVenueContext(setupIntent.id, event.type, async () => {
    const deposit = await deps.deposits.getBySetupIntentId(setupIntent.id);
    if (!deposit) return;

    if (deposit.holdId !== null && deposit.reservationId === null) {
      if ((await deps.holds.getById(deposit.holdId)) === null) return;
      if (deposit.status === "pending") {
        await deps.deposits.holdSetupIntent(
          deposit.id,
          setupIntent.id,
          paymentMethodId,
          customerId
        );
      }
      return;
    }
    if (deposit.reservationId === null) return;

    if (deposit.status === "pending") {
      await deps.deposits.holdSetupIntent(deposit.id, setupIntent.id, paymentMethodId, customerId);
    }
    if (deposit.status === "pending" || deposit.status === "held") {
      await onEventDepositHeld(
        { id: deposit.id, reservationId: deposit.reservationId },
        deps.deposits
      );
    }
  });
}

async function onSetupIntentSetupFailed(event: Stripe.Event): Promise<void> {
  const setupIntent = event.data.object as Stripe.SetupIntent;
  logger.info(
    { setupIntentId: setupIntent.id },
    "setup intent failed; the deposit stays pending for a retry"
  );
}

async function onSetupIntentCanceled(event: Stripe.Event, deps: WebhookDeps): Promise<void> {
  const setupIntent = event.data.object as Stripe.SetupIntent;
  await withSetupIntentVenueContext(setupIntent.id, event.type, async () => {
    const deposit = await deps.deposits.getBySetupIntentId(setupIntent.id);
    if (!deposit) return;
    if (deposit.status === "pending" && deposit.reservationId !== null) {
      await onEventDepositFailed({ reservationId: deposit.reservationId });
    }
  });
}

function createWebhookRouter(deps: WebhookDeps): WebhookEventRouter {
  return new WebhookEventRouter()
    .register("payment_intent.payment_failed", (event) => onPaymentIntentPaymentFailed(event))
    .register("payment_intent.succeeded", (event) => onPaymentIntentSucceeded(event, deps))
    .register("payment_intent.amount_capturable_updated", (event) =>
      onPaymentIntentAmountCapturableUpdated(event, deps)
    )
    .register("payment_intent.canceled", (event) => onPaymentIntentCanceled(event, deps))
    .register("setup_intent.succeeded", (event) => onSetupIntentSucceeded(event, deps))
    .register("setup_intent.setup_failed", (event) => onSetupIntentSetupFailed(event))
    .register("setup_intent.canceled", (event) => onSetupIntentCanceled(event, deps))
    .register("charge.refunded", (event) => onChargeRefunded(event, deps))
    .register("charge.refund.updated", (event) => onChargeRefundUpdated(event, deps));
}

export const stripeWebhookRoutes: FastifyPluginAsync = async (fastify) => {
  // Scoped to this plugin's routes only (fastify.register encapsulation) — captures
  // the untouched request bytes into request.rawBody before the JSON body parser
  // consumes the stream, so signature verification below runs against the exact
  // bytes Stripe sent, not a re-serialization of the parsed body.
  fastify.addHook("preParsing", createRawBodyCaptureHook());

  const webhookRouter = createWebhookRouter({
    deposits: fastify.services.depositService,
    payments: fastify.payments,
    holds: fastify.services.holdService,
  });

  fastify.post("/api/v1/stripe/webhook", async (request, reply) => {
    // Fail closed if the signing secret is not configured. An empty secret
    // makes Stripe's HMAC verification use an empty (publicly known) key,
    // which would accept forged events — so never reach verification without
    // a real secret. Deposits are disabled in this state anyway.
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
    if (!webhookSecret) {
      return reply
        .code(503)
        .send(
          createProblemDetails(503, "Service Unavailable", "Stripe webhooks are not configured")
        );
    }

    const signature = request.headers["stripe-signature"];

    if (!signature || typeof signature !== "string") {
      return reply
        .code(400)
        .send(createProblemDetails(400, "Bad Request", "Missing stripe-signature header"));
    }

    // Raw bytes are captured by the preParsing hook registered above, before
    // Fastify's JSON parser touches the stream. Fail closed rather than fall
    // back to a JSON.stringify(request.body) reconstruction — that would
    // verify the signature against re-serialized JSON, not what Stripe signed.
    const rawBody = request.rawBody;
    if (!rawBody) {
      fastify.log.error("Stripe webhook: raw body was not captured — refusing to verify");
      return reply
        .code(500)
        .send(createProblemDetails(500, "Internal Server Error", "Unable to verify webhook"));
    }

    const { verifyStripeWebhookSignature } =
      await import("../services/stripe-webhook-signature.js");

    let event: Stripe.Event;
    try {
      event = verifyStripeWebhookSignature(rawBody, signature, webhookSecret);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid webhook signature";
      return reply.code(400).send(createProblemDetails(400, "Bad Request", message));
    }

    try {
      await webhookRouter.dispatch(event);
    } catch (err) {
      // Handler threw — likely a transient failure (DB blip, network error).
      // Return 5xx so Stripe retries. Idempotency guards in the deposit service
      // (CAS updateMany + Stripe idempotency keys) make retries safe.
      fastify.log.error({ err, eventType: event.type }, "Error handling Stripe webhook event");
      return reply
        .code(500)
        .send(createProblemDetails(500, "Internal Server Error", "Webhook handler failed"));
    }

    return reply.code(200).send({ received: true });
  });
};
