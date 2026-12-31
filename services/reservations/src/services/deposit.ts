import type { Deposit, DepositStatus, Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { takesDepositsIn, type OwedRefund } from "@mbe/types";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { isProfileEmail } from "./guest-profile-email.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import {
  recordReservationEvent,
  SYSTEM_ACTOR,
  type ReservationEventActor,
} from "./reservation-events.js";
import { StripeOperationError } from "./stripe.js";
import type { PaymentsPort } from "../transitions/ports.js";
import { transitionDeposit, DepositTransitionError } from "./deposit-state-machine.js";
import { quoteDeposit } from "@mbe/cancellation-policy";
import type { DepositType } from "@mbe/cancellation-policy";
import { sameEmail } from "./email-match.js";

/**
 * Bookings whose `startTime` is more than 6 days away use a Stripe `SetupIntent`
 * (`usage: "off_session"`) instead of a `capture_method: "manual"` `PaymentIntent`,
 * staying safely inside Stripe's ~7-day manual authorization expiry window (#12870).
 */
export const SETUP_INTENT_THRESHOLD_MS = 6 * 24 * 60 * 60 * 1000;

/**
 * True when a booking's `startTime` is strictly more than 6 days after `now`
 * and must collect a saved payment method via `SetupIntent` rather than an
 * expiring manual-capture hold (#12870).
 */
export function shouldUseSetupIntent(startTime: Date | string, now: Date = new Date()): boolean {
  return new Date(startTime).getTime() - now.getTime() > SETUP_INTENT_THRESHOLD_MS;
}

/**
 * The subset of {@link StripeService} that DepositService depends on: the
 * transitions module's `PaymentsPort` minus the public-route intent-creation
 * and hold-voiding SetupIntent methods. Keeping this narrow makes the seam
 * explicit and lets tests inject `createInMemoryPayments` (or a plain object
 * of `vi.fn()`s) instead of mocking the `stripe` SDK module.
 */
export type StripePort = Omit<
  PaymentsPort,
  "createPaymentIntent" | "createSetupIntent" | "cancelSetupIntent"
>;

/**
 * Which flow produced a `forfeited` deposit — `DepositService#forfeit` is
 * called from three distinct places (a no-show forfeit, a guest late-cancel
 * forfeit, and the staff manual `/deposits/:id/forfeit` route), and only a
 * no-show retry replaying its OWN forfeit key is safe to recapture at its
 * full amount (#5744 LOW-A).
 */
export type DepositForfeitOrigin = "no_show" | "cancellation" | "staff";

/**
 * Narrow logger shape `_reconcileCaptureFailure`/CAS-guard writes need —
 * satisfied by `FastifyBaseLogger`. Defaults to a no-op so importing this
 * module never requires a logger to exist yet (module load order, unit
 * tests); `app.ts` wires the real fastify/pino logger in at bootstrap via
 * {@link setDepositServiceLogger}, mirroring `rls-context-mode.ts`'s
 * tripwire-logger pattern.
 */
export interface DepositServiceLogger {
  error(details: object, msg: string): void;
}

/** Actor for deposit transitions driven by a Stripe webhook delivery. */
const STRIPE_WEBHOOK_ACTOR: ReservationEventActor = { type: "system", id: "stripe-webhook" };

let logger: DepositServiceLogger = { error: () => undefined };

/**
 * Stripe error types specific enough to PROVE a capture attempt never
 * reached a chargeable state — the only types safe to combine with a
 * `requires_capture`/`canceled` retrieve result to roll back or write off a
 * row. Any other failure (a dropped connection, a generic API error, a rate
 * limit) leaves open the possibility the capture is still in flight or
 * already landed, so it must never drive a state change on its own — a
 * mistaken rollback there risks a double-capture on the inevitable retry
 * (#5722 M2).
 */
const CAPTURE_NEVER_HAPPENED_STRIPE_TYPES = new Set([
  "StripeInvalidRequestError",
  "StripeCardError",
  "StripeAuthenticationError",
  "StripePermissionError",
]);

/**
 * Safety window for {@link DepositService.verifyCaptureCompleted}'s
 * `requires_capture` rollback path: a `requires_capture` read alone does not
 * prove the capture attempt that set `forfeited`/`applied` is actually
 * finished — it may simply not have landed yet. Only once the capture
 * timestamp is older than this may the row be rolled back to `held`;
 * otherwise a concurrent retry could see `held`, re-issue its own action, and
 * then have the original capture land moments later on top of it (#5744
 * MEDIUM-A). Five minutes is comfortably beyond Stripe's own ~80s client
 * timeout for a single capture request.
 */
const ROLLBACK_SAFETY_WINDOW_MS = 5 * 60 * 1000;

/**
 * True once a capture-transition timestamp is old enough that the capture
 * attempt it recorded can no longer plausibly still be in flight — see
 * {@link ROLLBACK_SAFETY_WINDOW_MS}. Callers handle a missing timestamp
 * separately (it can never be proven old enough, but unlike a too-recent
 * timestamp it isn't retryable either) — see
 * {@link DepositService.verifyCaptureCompleted}.
 */
function isOldEnoughToRollBack(capturedAt: Date): boolean {
  return Date.now() - capturedAt.getTime() >= ROLLBACK_SAFETY_WINDOW_MS;
}

/** Stripe keeps an idempotency key for at least 24 hours; past that, a replay could charge twice. */
const IDEMPOTENT_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;

/** Wires the service's real logger in — called once at app bootstrap. */
export function setDepositServiceLogger(next: DepositServiceLogger): void {
  logger = next;
}

class DepositNotFoundError extends Error {
  constructor(id: string) {
    super(`Deposit not found: ${id}`);
    this.name = "DepositNotFoundError";
  }
}

/** How long a resent refund may still be on its way to Stripe. */
const REFUND_SEND_WINDOW_MS = 5 * 60_000;

/** Stripe turned the request down, so no money moved. Any other error leaves that open. */
const REFUND_REFUSED_STRIPE_TYPES: ReadonlySet<string> = new Set([
  "StripeInvalidRequestError",
  "StripeAuthenticationError",
  "StripePermissionError",
]);

export class DepositConcurrentUpdateError extends Error {
  constructor(id: string, action: string) {
    super(
      `Deposit ${id} concurrent update conflict: lost race on ${action}. Another transition completed first.`
    );
    this.name = "DepositConcurrentUpdateError";
  }
}

/**
 * `refundPartial`'s REFUND leg failed after its CAPTURE leg already
 * succeeded — the guest's card has been charged in full but the promised
 * refund never went out. Thrown as a distinct type (never the raw Stripe
 * error) so callers can never mistake this for a fully-resolved operation
 * just because the row's `status` already reads `partial_refunded` — that
 * field is written DB-first, before either Stripe call, so it matches the
 * target status regardless of whether the refund leg ever ran (#5722 H1).
 * The row is deliberately left at `partial_refunded` (never rolled back —
 * the card IS charged); a retry replays only the refund leg, since the
 * capture is a re-entrant, idempotency-keyed no-op.
 */
export class DepositRefundLegIncompleteError extends Error {
  readonly depositId: string;
  override readonly cause: unknown;

  constructor(depositId: string, cause: unknown) {
    super(`Deposit ${depositId} refund leg failed after its capture leg already succeeded`);
    this.name = "DepositRefundLegIncompleteError";
    this.depositId = depositId;
    this.cause = cause;
  }
}

/**
 * A capture attempt failed and Stripe's PaymentIntent status could not be
 * confirmed as either resolved (`succeeded`) or proven never-to-have-happened
 * (`requires_capture`/`canceled`, verified via an error type that rules out
 * an in-flight request) — e.g. a `StripeConnectionError` where the capture
 * may still land moments later, or a non-terminal status like `processing`/
 * `requires_action`. The row is deliberately left untouched at its
 * optimistic target status (never guessed at), but this is NOT a confirmed
 * success: callers must never treat this the same as a verified `succeeded`
 * (#5722 M2, M3).
 */
export class DepositCaptureAmbiguousError extends Error {
  readonly depositId: string;
  readonly intentStatus: string;
  override readonly cause: unknown;

  constructor(depositId: string, intentStatus: string, cause: unknown) {
    super(
      `Deposit ${depositId} capture failed and Stripe's PaymentIntent status (${intentStatus}) is not confirmed`
    );
    this.name = "DepositCaptureAmbiguousError";
    this.depositId = depositId;
    this.intentStatus = intentStatus;
    this.cause = cause;
  }
}

/**
 * A refund's Stripe cancel failed and the retrieved PaymentIntent shows the
 * authorization was already captured (`succeeded`, or `processing` on its way
 * there) — e.g. captured from the Stripe dashboard. Nothing can be released:
 * the row has been rolled back to `held`, and the money must be returned with
 * a real refund, never recorded as one here (#5753 stripe-flow review).
 */
export class DepositAlreadyCapturedError extends Error {
  readonly depositId: string;
  readonly stripePaymentIntentId: string;
  readonly intentStatus: string;
  override readonly cause: unknown;

  constructor(
    depositId: string,
    stripePaymentIntentId: string,
    intentStatus: string,
    cause: unknown
  ) {
    super(
      `Deposit ${depositId} could not be released: PaymentIntent ${stripePaymentIntentId} is already ${intentStatus}`
    );
    this.name = "DepositAlreadyCapturedError";
    this.depositId = depositId;
    this.stripePaymentIntentId = stripePaymentIntentId;
    this.intentStatus = intentStatus;
    this.cause = cause;
  }
}

/**
 * A re-entrant retry (`refundPartial`'s capture-leg pre-check, or
 * {@link DepositService.verifyCaptureCompleted}) confirmed the underlying
 * PaymentIntent is `canceled` — the authorization died (e.g. Stripe
 * auto-canceled it after ~7 days uncaptured) before this deposit's capture
 * ever landed. Nothing was ever charged and nothing ever will be: the row
 * has been written off as `uncollectable`. Callers should report this as
 * resolved with no fee collected, never as a failure (#5722 R5 LOW-2).
 */
export class DepositWrittenOffUncollectableError extends Error {
  readonly depositId: string;

  constructor(depositId: string) {
    super(`Deposit ${depositId} was written off as uncollectable — nothing was charged`);
    this.name = "DepositWrittenOffUncollectableError";
    this.depositId = depositId;
  }
}

export interface CreateDepositOptions {
  /** The reservation this deposit is for; omit for a deposit taken for a hold (ADR-040). */
  reservationId?: string;
  /** The hold this deposit is taken for, before its booking confirms. */
  holdId?: string;
  amountCents: number;
  /**
   * The table upgrade fee inside `amountCents`, charged when the guest dines (#14805). Pass it only
   * where the guest is told so before paying.
   */
  upgradeFeeCents?: number | null;
  currency?: string;
  /**
   * Stripe PaymentIntent id, set at creation so the row is never orphaned in
   * `pending` with a null intent (which would make the `payment_intent.succeeded`
   * webhook unable to find it). Written atomically in the single create.
   *
   * Optional because the authenticated staff-deposit flow ({@link ../routes/deposits.ts})
   * records a manual deposit with no Stripe PaymentIntent. The public booking-widget
   * flow always supplies it, closing the former create → link two-write window.
   */
  stripePaymentIntentId?: string;
  /**
   * Stripe SetupIntent id for advance bookings (>6 days out) that save a payment
   * method off-session instead of holding an expiring manual PaymentIntent (#12870).
   */
  stripeSetupIntentId?: string;
  /** Saved Stripe PaymentMethod id (normally populated by `setup_intent.succeeded`). */
  stripePaymentMethodId?: string;
  /** Optional Stripe customer id, written in the same atomic create. */
  stripeCustomerId?: string;
}

/**
 * Service for deposit lifecycle management.
 * Delegates Stripe API calls to StripeService.
 * State transitions are enforced by the deposit state machine.
 */
export class DepositService {
  constructor(private readonly stripe: StripePort) {}

  /**
   * Creates a new deposit in `pending` state with its Stripe PaymentIntent or
   * SetupIntent id already set, in a single atomic write. This eliminates the
   * former create → linkPaymentIntent two-write window that could leave the row
   * stuck in `pending` with a null intent (invisible to the succeeded webhook).
   */
  async create(options: CreateDepositOptions): Promise<Deposit> {
    return prisma.deposit.create({
      data: {
        ...(options.reservationId ? { reservationId: options.reservationId } : {}),
        ...(options.holdId ? { holdId: options.holdId } : {}),
        amountCents: options.amountCents,
        ...(options.upgradeFeeCents ? { upgradeFeeCents: options.upgradeFeeCents } : {}),
        currency: options.currency ?? "usd",
        status: "pending",
        ...(options.stripePaymentIntentId
          ? { stripePaymentIntentId: options.stripePaymentIntentId }
          : {}),
        ...(options.stripeSetupIntentId
          ? { stripeSetupIntentId: options.stripeSetupIntentId }
          : {}),
        ...(options.stripePaymentMethodId
          ? { stripePaymentMethodId: options.stripePaymentMethodId }
          : {}),
        ...(options.stripeCustomerId ? { stripeCustomerId: options.stripeCustomerId } : {}),
      },
    });
  }

  /**
   * Retrieves a deposit by its ID.
   */
  async getById(id: string): Promise<Deposit | null> {
    return prisma.deposit.findUnique({ where: { id } });
  }

  /**
   * Retrieves a deposit by the associated reservation ID.
   */
  async getByReservationId(reservationId: string): Promise<Deposit | null> {
    return prisma.deposit.findUnique({ where: { reservationId } });
  }

  /**
   * Retrieves the deposit taken for a hold (ADR-040), before its booking confirms.
   */
  async getByHoldId(holdId: string): Promise<Deposit | null> {
    return prisma.deposit.findUnique({ where: { holdId } });
  }

  /**
   * Retrieves a deposit by the Stripe PaymentIntent ID.
   */
  async getByPaymentIntentId(stripePaymentIntentId: string): Promise<Deposit | null> {
    return prisma.deposit.findFirst({ where: { stripePaymentIntentId } });
  }

  /**
   * Retrieves a deposit by the Stripe SetupIntent ID (#12870).
   */
  async getBySetupIntentId(stripeSetupIntentId: string): Promise<Deposit | null> {
    return prisma.deposit.findFirst({ where: { stripeSetupIntentId } });
  }

  /**
   * Lists every deposit for a venue's reservations on a given date — the
   * batch read the deposit-exposure dashboard needs (#5832). `deposits`
   * carries no `venue_id`/`date` column of its own (ADR-026 §1), so it is
   * scoped via a nested relation filter through its unique `reservationId`,
   * joining `Reservation.venueId` + `Reservation.date` — the same shape the
   * `deposit_isolation` RLS policy's own `EXISTS (... FROM reservations ...)`
   * subquery checks. Callers must run this inside `runWithVenueContext(venueId, ...)`
   * (see `../routes/deposits.ts`) so the RLS backstop is active for the
   * query, not just the explicit `where` filter here.
   */
  async listByVenueAndDate(venueId: string, date: Date): Promise<Deposit[]> {
    return prisma.deposit.findMany({ where: { reservation: { venueId, date } } });
  }

  /**
   * Links a Stripe PaymentIntent to a pending deposit.
   * Called immediately after creating the PaymentIntent so the webhook can find it.
   */
  async linkPaymentIntent(
    depositId: string,
    stripePaymentIntentId: string,
    stripeCustomerId?: string
  ): Promise<Deposit> {
    return prisma.deposit.update({
      where: { id: depositId },
      data: {
        stripePaymentIntentId,
        ...(stripeCustomerId ? { stripeCustomerId } : {}),
      },
    });
  }

  /**
   * Transitions deposit from `pending` → `held`.
   * Called after Stripe confirms the PaymentIntent is authorized.
   *
   * Atomic compare-and-swap: only writes if the row is still `pending` when
   * the update runs. Without this guard, a Stripe `payment_intent.succeeded`
   * webhook delivered twice (Stripe retries on non-2xx) could re-transition
   * an already-held (or already-refunded) deposit back to `held`. A racing
   * call gets `count === 0` and returns `false` — the caller treats that as
   * an idempotent no-op rather than an error.
   */
  async hold(
    depositId: string,
    stripePaymentIntentId: string,
    actor: ReservationEventActor = STRIPE_WEBHOOK_ACTOR
  ): Promise<boolean> {
    const deposit = await this._requireDeposit(depositId);
    transitionDeposit(deposit.status, "held"); // throws if invalid

    const count = await this._casWithEvent(
      depositId,
      "pending",
      {
        status: "held",
        stripePaymentIntentId,
        heldAt: new Date(),
      },
      actor
    );

    return count > 0;
  }

  /**
   * Records an immediate-capture (`capture_method: "automatic"`) PaymentIntent as captured
   * (`pending` → `held` → `applied`) without issuing a Stripe capture call (Stripe already
   * captured the funds on confirmation). Safe under concurrent `payment_intent.succeeded`
   * deliveries: returns `false` if another delivery already moved the deposit to `applied`.
   */
  async markCaptured(
    depositId: string,
    stripePaymentIntentId: string,
    actor: ReservationEventActor = STRIPE_WEBHOOK_ACTOR
  ): Promise<boolean> {
    const deposit = await this._requireDeposit(depositId);
    if (deposit.status === "applied") {
      return false;
    }

    if (deposit.status === "pending") {
      try {
        await this.hold(depositId, stripePaymentIntentId, actor);
      } catch (err) {
        // Another concurrent delivery may have moved pending -> held or applied between read and hold().
        if (!(err instanceof DepositTransitionError)) throw err;
      }
    }

    const current = await this._requireDeposit(depositId);
    if (current.status === "applied") {
      return false;
    }
    transitionDeposit(current.status, "applied");

    const count = await this._casWithEvent(
      depositId,
      "held",
      {
        status: "applied",
        stripePaymentIntentId,
        appliedAt: new Date(),
      },
      actor
    );

    return count > 0;
  }

  /**
   * Transitions a SetupIntent-backed deposit from `pending` → `held` and records
   * the saved `stripePaymentMethodId` from `setup_intent.succeeded` (#12870).
   *
   * Atomic compare-and-swap on `status = "pending"`, so concurrent or duplicate
   * webhook deliveries safely no-op (`false`) instead of double-transitioning.
   */
  async holdSetupIntent(
    depositId: string,
    stripeSetupIntentId: string,
    stripePaymentMethodId: string,
    stripeCustomerId?: string,
    actor: ReservationEventActor = STRIPE_WEBHOOK_ACTOR
  ): Promise<boolean> {
    const deposit = await this._requireDeposit(depositId);
    transitionDeposit(deposit.status, "held"); // throws if invalid

    const count = await this._casWithEvent(
      depositId,
      "pending",
      {
        status: "held",
        stripeSetupIntentId,
        stripePaymentMethodId,
        ...(stripeCustomerId ? { stripeCustomerId } : {}),
        heldAt: new Date(),
      },
      actor
    );

    return count > 0;
  }

  /**
   * Issues a Stripe refund (full or partial, capped at Stripe's real remaining refundable charge
   * amount) for an already-captured (`applied`) deposit — used both when an automatic-capture
   * Big Table deposit settles after its table hold was released and when an `applied` deposit is
   * refunded on cancellation. Idempotent past Stripe's 24h idempotency-key TTL by verifying both
   * `postCaptureRefundCents` and Stripe ground truth (`findDepositRefund` / `getChargeAmounts`).
   */
  async refundCaptured(
    depositId: string,
    refundAmountCents?: number,
    keySuffix = "eventLostRefund"
  ): Promise<{ refundedCents: number }> {
    const deposit = await this._requireDeposit(depositId);
    if (deposit.status !== "applied") {
      return { refundedCents: 0 };
    }

    const targetCents = Math.min(refundAmountCents ?? deposit.amountCents, deposit.amountCents);
    if (targetCents <= 0) {
      return { refundedCents: 0 };
    }

    const alreadyRecorded = deposit.postCaptureRefundCents ?? 0;
    if (alreadyRecorded >= targetCents) {
      return { refundedCents: 0 };
    }

    const pi = deposit.stripePaymentIntentId;
    if (!pi) {
      await this.recordPostCaptureRefund(deposit.id, targetCents);
      return { refundedCents: targetCents - alreadyRecorded };
    }

    const existing = await this.stripe.findDepositRefund(pi, deposit.id);
    if (existing && existing.amount >= targetCents) {
      await this.recordPostCaptureRefund(deposit.id, existing.amount);
      return { refundedCents: 0 };
    }

    const { capturedCents, refundedCents: stripeRefundedCents } =
      await this.stripe.getChargeAmounts(pi);
    const maxRefundable = Math.min(deposit.amountCents, capturedCents) - stripeRefundedCents;
    const owed =
      Math.min(targetCents - stripeRefundedCents, maxRefundable) -
      (deposit.refundSettledCents ?? 0);
    if (owed <= 0) {
      if (stripeRefundedCents + (deposit.refundSettledCents ?? 0) > alreadyRecorded) {
        await this.recordPostCaptureRefund(deposit.id, stripeRefundedCents);
      }
      return { refundedCents: 0 };
    }

    const failed = await this.stripe.countFailedDepositRefunds(pi, deposit.id, "refundPartial");
    const key = `${deposit.id}:${keySuffix}:${owed}${failed > 0 ? `:${failed}` : ""}`;
    await this.sendOwedRefund(deposit, () =>
      this.stripe.createPartialRefund(pi, owed, deposit.id, key)
    );
    await this.recordPostCaptureRefund(deposit.id, stripeRefundedCents + owed);
    return { refundedCents: owed };
  }

  /**
   * Transitions deposit from `held` → `applied`.
   * Captures the Stripe PaymentIntent (charges the card).
   *
   * DB-first: the status row moves to `applied` before Stripe is called, so a
   * DB failure never leaves a charged card with a `held` row. The Stripe call
   * uses an idempotency key so retries don't double-capture. If Stripe fails
   * after the DB write, the row is rolled back to `held` (retryable).
   */
  async apply(depositId: string): Promise<Deposit> {
    return this._captureAndTransition(depositId, "applied", "appliedAt", "apply");
  }

  /**
   * Transitions deposit from `held` → `refunded`.
   * Cancels the Stripe PaymentIntent (releases the authorization).
   *
   * DB-first with a Stripe idempotency key. If the Stripe cancel call
   * throws, {@link _reconcileCancelFailure} checks the PaymentIntent's REAL
   * status: only a confirmed `canceled` keeps `refunded`; anything else rolls
   * back to `held` (#5753).
   *
   * `skipStripeCancel` is for the Stripe-initiated path
   * (`payment_intent.canceled` webhook): the intent is already canceled on
   * Stripe's side (that is the event), so calling cancelPaymentIntent again
   * would fail against an already-canceled intent.
   */
  async refund(
    depositId: string,
    options: {
      skipStripeCancel?: boolean;
      onlyUnlinked?: boolean;
      actor?: ReservationEventActor;
    } = {}
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);
    transitionDeposit(deposit.status, "refunded"); // throws if invalid

    // Atomic compare-and-swap: only update if the row is still in the observed
    // status. count === 0 means another concurrent transition won the race.
    const count = await this._casWithEvent(
      depositId,
      deposit.status,
      { status: "refunded", refundedAt: new Date() },
      options.actor ?? (options.skipStripeCancel ? STRIPE_WEBHOOK_ACTOR : SYSTEM_ACTOR),
      options.onlyUnlinked ? { reservationId: null } : undefined
    );

    if (count === 0) {
      throw new DepositConcurrentUpdateError(depositId, "refund");
    }

    // Fetch the updated row to return consistent state.
    const updated = await this._requireDeposit(depositId);

    if (deposit.stripePaymentIntentId && !options.skipStripeCancel) {
      try {
        await this.stripe.cancelPaymentIntent(deposit.stripePaymentIntentId, `${depositId}:refund`);
      } catch (error) {
        await this._reconcileCancelFailure(depositId, deposit.stripePaymentIntentId, error);
      }
    }

    return updated;
  }

  /**
   * Settles a held deposit once its guest has dined (#14805): charges the table upgrade fee they
   * agreed to, if any, and lets the rest go. The fee is the smaller of what they agreed to and what
   * the table they sat at costs now, so a party staff moved to a plain table pays nothing.
   * `waiveFee` lets the whole deposit go.
   *
   * A card hold is captured for the fee alone, so the guest never sees the full amount charged and
   * refunded. The row ends `partial_refunded` with `upgradeFeeChargedCents` set. A capture that
   * provably failed puts it back to `held`; one with no clear answer is left for
   * {@link confirmVisitCharge}.
   */
  async settleVisit(
    depositId: string,
    options: { actor?: ReservationEventActor; waiveFee?: boolean } = {}
  ): Promise<Deposit> {
    const { actor = SYSTEM_ACTOR, waiveFee = false } = options;
    const deposit = await prisma.deposit.findUnique({
      where: { id: depositId },
      include: { reservation: { select: { table: { select: { upgradeFeeCents: true } } } } },
    });
    const feeCents =
      waiveFee || !deposit
        ? 0
        : Math.min(
            deposit.amountCents,
            deposit.upgradeFeeCents ?? 0,
            deposit.reservation?.table.upgradeFeeCents ?? 0
          );
    if (!deposit || feeCents <= 0) return this.refund(depositId, { actor });

    const releasedCents = deposit.amountCents - feeCents;
    // A saved card holds nothing: this charges it for the fee and no more.
    if (deposit.stripeSetupIntentId)
      return this.refundPartial(depositId, releasedCents, actor, feeCents);

    transitionDeposit(deposit.status, "partial_refunded"); // throws if invalid
    const count = await this._casWithEvent(
      depositId,
      deposit.status,
      {
        status: "partial_refunded",
        refundedAt: new Date(),
        feeAmountCents: feeCents,
        refundAmountCents: releasedCents,
        upgradeFeeChargedCents: feeCents,
      },
      actor
    );
    if (count === 0) throw new DepositConcurrentUpdateError(depositId, "settleVisit");

    if (deposit.stripePaymentIntentId) {
      try {
        await this.stripe.capturePaymentIntent(
          deposit.stripePaymentIntentId,
          `${depositId}:visitFee:${feeCents}`,
          feeCents
        );
      } catch (error) {
        // Returns only when Stripe confirms the charge landed; every other case throws.
        await this._reconcileCaptureFailure(
          depositId,
          deposit.stripePaymentIntentId,
          "partial_refunded",
          "refundedAt",
          error
        );
      }
    }
    return this._requireDeposit(depositId);
  }

  /**
   * Checks with Stripe that an upgrade fee recorded as charged really was, and finishes the job when
   * it was not (#14805). {@link settleVisit} records the charge before making it, so a lost answer
   * leaves a row nobody else looks at again. Call it only once the charge can no longer be in flight.
   */
  async confirmVisitCharge(
    depositId: string,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<void> {
    const deposit = await this._requireDeposit(depositId);
    if (deposit.status !== "partial_refunded" || !deposit.upgradeFeeChargedCents) return;
    const chargedAt = deposit.refundedAt;
    if (!chargedAt || !isOldEnoughToRollBack(chargedAt)) return;

    if (!deposit.stripePaymentIntentId) {
      if (Date.now() - chargedAt.getTime() >= IDEMPOTENT_REPLAY_WINDOW_MS) {
        // Reported once: another sweep could learn nothing more, so it is left to a person.
        await this._finishVisitChargeCheck(depositId);
        throw new DepositCaptureAmbiguousError(
          depositId,
          "unknown",
          new Error("Off-session charge is too old to replay without risking a second charge")
        );
      }
      try {
        // Same idempotency key as the first try: Stripe charges once, whichever try reached it.
        await this.refundPartial(depositId, deposit.refundAmountCents ?? 0, actor);
      } catch (error) {
        const cause = error instanceof DepositCaptureAmbiguousError ? error.cause : null;
        // Under this key a decline is the first try's answer too. Any other refusal is about the
        // replay alone, and the first try may have charged the card.
        const declined =
          cause instanceof StripeOperationError && cause.stripeType === "StripeCardError";
        if (declined) await this._rollbackToHeld(depositId, "partial_refunded", "refundedAt");
        throw error;
      }
      return;
    }

    const { status } = await this.stripe.retrievePaymentIntent(deposit.stripePaymentIntentId);
    if (status === "processing") return;
    if (status === "succeeded") return this._finishVisitChargeCheck(depositId);

    if (status === "requires_capture") {
      const count = await this._rollbackToHeld(depositId, "partial_refunded", "refundedAt");
      if (count > 0) await this.settleVisit(depositId, { actor });
      return;
    }
    // A saved card that needs its owner to act will never be charged: make sure, then write it off.
    if (status !== "canceled") {
      await this.stripe.cancelPaymentIntent(
        deposit.stripePaymentIntentId,
        `${depositId}:visitFee:cancel`
      );
    }
    await this._writeOffUncollectable(depositId, "partial_refunded", "refundedAt");
  }

  /** Takes a charge off the sweep's list (#14965). */
  private async _finishVisitChargeCheck(depositId: string): Promise<void> {
    await prisma.deposit.update({
      where: { id: depositId },
      data: { upgradeFeeCheckedAt: new Date() },
    });
  }

  /**
   * Writes off a deposit recorded as captured (`applied` / `forfeited` /
   * `partial_refunded`) whose capture never landed and whose intent the caller
   * has already cancelled: nothing was charged and nothing ever will be. The
   * same write-off `refundPartial` does for an intent it finds `canceled`.
   * Compare-and-swap on `fromStatus`; returns the CAS count (0 = the row moved).
   */
  async writeOffUncaptured(
    depositId: string,
    fromStatus: "applied" | "forfeited" | "partial_refunded"
  ): Promise<number> {
    const timestampField = (
      {
        applied: "appliedAt",
        forfeited: "forfeitedAt",
        partial_refunded: "refundedAt",
      } as const
    )[fromStatus];
    return this._writeOffUncollectable(depositId, fromStatus, timestampField);
  }

  /**
   * Transitions deposit from `held` → `uncollectable` when Stripe cancels the
   * authorization itself — a Stripe-internal cancellation such as the ~7-day
   * hold expiring (`cancellation_reason` other than a human/API-chosen one; see
   * `onPaymentIntentCanceled`) — before any capture was attempted. This is
   * the SAME "authorization died before we could act" condition the
   * no-show/forfeit capture-failure path already reaches via `_reconcileCaptureFailure`/`verifyCaptureCompleted`,
   * which write the row off as `uncollectable`; this webhook-first path used to
   * call {@link refund} instead, landing the identical scenario at `refunded` —
   * a label that wrongly implies an active refund decision rather than a dead,
   * uncollectable authorization. Unifies both paths on `uncollectable`
   * (#5725 item 3). No Stripe call is made: the intent is already canceled on
   * Stripe's side (that is the event that triggers this).
   */
  async expireAuthorization(
    depositId: string,
    actor: ReservationEventActor = STRIPE_WEBHOOK_ACTOR
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);
    transitionDeposit(deposit.status, "uncollectable"); // throws if invalid

    // Atomic compare-and-swap: only update if the row is still in the observed
    // status. count === 0 means another concurrent transition won the race.
    const count = await this._casWithEvent(
      depositId,
      deposit.status,
      { status: "uncollectable", uncollectableAt: new Date() },
      actor
    );

    if (count === 0) {
      throw new DepositConcurrentUpdateError(depositId, "expireAuthorization");
    }

    return this._requireDeposit(depositId);
  }

  /**
   * Reconciles a `charge.refunded` webhook against a deposit that already
   * reached a capture-based terminal status (`applied`/`forfeited`/
   * `partial_refunded`) — e.g. a refund issued through the Stripe dashboard
   * after our own capture. Deliberately does not move `status`: this is a
   * reconciliation annotation on an already-terminal state, not a new
   * transition for the state machine to reason about.
   *
   * `amountRefundedCents` is Stripe's own cumulative `amount_refunded` on the
   * charge — it is NOT necessarily all "post-capture" money. `refundPartial`
   * issues its OWN Stripe refund of `refundAmountCents` as part of the SAME
   * `held` → `partial_refunded` transition, and that refund fires this exact
   * `charge.refunded` webhook — so for a `partial_refunded` deposit, the
   * cumulative amount already includes what WE sent back. Subtracting our own
   * leg first means only a refund issued ON TOP of it (e.g. a further
   * dashboard refund) is ever recorded as post-capture; an amount at or below
   * our own leg records nothing (#5725 HIGH-1). That holds whoever sent it: a refund staff made
   * by hand because ours failed is the planned one, not an extra one (#15107).
   *
   * The write is also monotonic: Stripe webhooks can be redelivered or arrive
   * out of order, so a smaller/earlier cumulative amount must never regress an
   * already-recorded larger one (#5725 MEDIUM-2). This means a refund that
   * later FAILS — Stripe lowers `amount_refunded` and reports it via
   * `charge.refund.updated` — is not taken off here: this stays what the guest
   * is due, and {@link refreshRefundOwed} records what is missing (#15129).
   */
  async recordPostCaptureRefund(depositId: string, amountRefundedCents: number): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);

    // What was paid outside Stripe is part of what the guest is due (#15136).
    const settledCents = deposit.status === "applied" ? (deposit.refundSettledCents ?? 0) : 0;
    const postCaptureCents =
      amountRefundedCents - this._plannedRefundCents(deposit, amountRefundedCents) + settledCents;

    if (postCaptureCents <= 0) {
      return deposit;
    }

    await prisma.deposit.updateMany({
      where: {
        id: depositId,
        OR: [
          { postCaptureRefundCents: null },
          { postCaptureRefundCents: { lt: postCaptureCents } },
        ],
      },
      data: { postCaptureRefundCents: postCaptureCents },
    });

    return this._requireDeposit(depositId);
  }

  /** What Stripe should have sent back in all, by the row's own record. */
  private _refundDueCents(deposit: Deposit, failedCents: number): number {
    if (deposit.status === "applied") {
      return Math.max(deposit.postCaptureRefundCents ?? 0, failedCents);
    }
    // A kept upgrade fee and a saved card's fee are charges with no refund behind them.
    const isRefund =
      deposit.status === "partial_refunded" &&
      !deposit.upgradeFeeChargedCents &&
      !deposit.stripeSetupIntentId;
    return isRefund ? (deposit.refundAmountCents ?? 0) : 0;
  }

  /**
   * Records what the guest is still owed after a refund Stripe accepted failed later, for example
   * at their bank (#15129). Reads Stripe's total rather than the event, so a late or repeated event
   * about an old refund changes nothing once a newer one, ours or a dashboard one, went through.
   * `failedCents` is the refund that failed; it counts when the row had not recorded it yet.
   */
  async refreshRefundOwed(
    depositId: string,
    failedCents = 0,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);
    const dueCents = this._refundDueCents(deposit, failedCents);
    if (!deposit.stripePaymentIntentId || dueCents <= 0) return deposit;

    const charge = await this.stripe.getChargeAmounts(deposit.stripePaymentIntentId);
    const owedCents =
      Math.min(dueCents, charge.capturedCents) -
      charge.refundedCents -
      (deposit.refundSettledCents ?? 0);
    const refundOwedCents = owedCents > 0 ? owedCents : null;
    if (refundOwedCents === deposit.refundOwedCents) return deposit;

    const venueId = getCurrentVenueId();
    await inVenueTransaction(prisma, venueId, async (tx) => {
      const { count } = await tx.deposit.updateMany({
        where: {
          id: depositId,
          refundOwedCents: deposit.refundOwedCents,
          refundSettledCents: deposit.refundSettledCents,
        },
        data: {
          refundOwedCents,
          ...(refundOwedCents !== null && deposit.status === "applied"
            ? { postCaptureRefundCents: dueCents }
            : {}),
        },
      });
      const isNews = (refundOwedCents === null) !== (deposit.refundOwedCents === null);
      if (count === 0 || !isNews || deposit.reservationId === null) return;
      const settled = { depositStatus: deposit.status };
      const failed = { depositStatus: "refund_failed" };
      await recordReservationEvent(tx, {
        reservationId: deposit.reservationId,
        venueId,
        kind: "deposit_transition",
        actor,
        from: refundOwedCents === null ? failed : settled,
        to: refundOwedCents === null ? settled : failed,
      });
    });
    return this._requireDeposit(depositId);
  }

  /** Sends what {@link refreshRefundOwed} found owing. Sends nothing when nothing is owed. */
  async retryFailedRefund(
    depositId: string,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);
    const paymentIntentId = deposit.stripePaymentIntentId;
    if (!deposit.refundOwedCents || !paymentIntentId) return deposit;

    const dueCents = this._refundDueCents(deposit, 0);
    if (deposit.status === "partial_refunded") {
      await this.refundPartial(depositId, dueCents, actor);
    } else {
      const charge = await this.stripe.getChargeAmounts(paymentIntentId);
      const toSend =
        Math.min(dueCents, charge.capturedCents) -
        charge.refundedCents -
        (deposit.refundSettledCents ?? 0);
      if (toSend > 0) {
        const failed = await this.stripe.countFailedDepositRefunds(
          paymentIntentId,
          depositId,
          "refundPartial"
        );
        const key = `${depositId}:retryRefund:${toSend}:${failed}`;
        await this.sendOwedRefund(deposit, () =>
          this.stripe.createPartialRefund(paymentIntentId, toSend, depositId, key)
        );
      }
    }
    const updated = await this.refreshRefundOwed(depositId, 0, actor);
    // Stripe answered: if it failed again, it can be sent or marked as paid at once.
    await prisma.deposit.updateMany({
      where: { id: depositId, refundRetriedAt: updated.refundRetriedAt },
      data: { refundRetriedAt: null },
    });
    return updated;
  }

  /**
   * Sends an owed refund to Stripe with the deposit stamped, so {@link settleRefundOutsideStripe}
   * cannot count it as paid meanwhile. Refuses when it was already marked as paid or is being sent
   * (#15136). A clear refusal takes the stamp off again (#15153). Nothing owed needs no stamp.
   */
  async sendOwedRefund(deposit: Deposit, send: () => Promise<unknown>): Promise<void> {
    if (!deposit.refundOwedCents) {
      await send();
      return;
    }
    const refundRetriedAt = new Date();
    const { count } = await prisma.deposit.updateMany({
      where: {
        id: deposit.id,
        refundOwedCents: deposit.refundOwedCents,
        refundSettledCents: deposit.refundSettledCents,
        OR: [
          { refundRetriedAt: null },
          { refundRetriedAt: { lt: new Date(refundRetriedAt.getTime() - REFUND_SEND_WINDOW_MS) } },
        ],
      },
      data: { refundRetriedAt },
    });
    if (count === 0) throw new DepositConcurrentUpdateError(deposit.id, "sendOwedRefund");
    try {
      await send();
    } catch (error) {
      if (
        error instanceof StripeOperationError &&
        REFUND_REFUSED_STRIPE_TYPES.has(error.stripeType)
      ) {
        await prisma.deposit.updateMany({
          where: { id: deposit.id, refundRetriedAt },
          data: { refundRetriedAt: null },
        });
      }
      throw error;
    }
  }

  /**
   * Records that the venue gave the guest what is owed outside Stripe, for example in cash (#15136).
   * The amount stays on the row and every later refund leaves it out, so it is never paid twice.
   */
  async settleRefundOutsideStripe(
    depositId: string,
    expectedCents: number,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<Deposit> {
    const conflict = () => new DepositConcurrentUpdateError(depositId, "settleRefundOutsideStripe");
    // Read before Stripe is asked: a resend that starts after this changes the stamp, and the
    // write below then finds no row.
    const { refundOwedCents, refundRetriedAt } = await this._requireDeposit(depositId);
    const isBeingSent =
      refundRetriedAt !== null && refundRetriedAt.getTime() > Date.now() - REFUND_SEND_WINDOW_MS;
    if (refundOwedCents !== expectedCents || isBeingSent) throw conflict();

    // A resend that got through since is not the venue's cash.
    const deposit = await this.refreshRefundOwed(depositId);
    if (deposit.refundOwedCents !== expectedCents) throw conflict();

    const venueId = getCurrentVenueId();
    await inVenueTransaction(prisma, venueId, async (tx) => {
      const { count } = await tx.deposit.updateMany({
        where: {
          id: depositId,
          refundOwedCents: expectedCents,
          refundSettledCents: deposit.refundSettledCents,
          refundRetriedAt,
        },
        data: {
          refundOwedCents: null,
          refundSettledCents: (deposit.refundSettledCents ?? 0) + expectedCents,
        },
      });
      if (count === 0) throw conflict();
      if (deposit.reservationId === null) return;
      await recordReservationEvent(tx, {
        reservationId: deposit.reservationId,
        venueId,
        kind: "deposit_transition",
        actor,
        from: { depositStatus: "refund_failed" },
        to: { depositStatus: "refund_settled" },
      });
    });
    return this._requireDeposit(depositId);
  }

  /** The venue's deposits whose guest is still owed a refund, newest visit first (#15137). */
  async listOwedRefunds(venueId: string): Promise<OwedRefund[]> {
    const deposits = await prisma.deposit.findMany({
      where: { reservation: { venueId }, refundOwedCents: { gt: 0 } },
      select: {
        refundOwedCents: true,
        currency: true,
        reservation: { select: { id: true, date: true, guestName: true } },
      },
      orderBy: { reservation: { date: "desc" } },
    });
    return deposits.flatMap(({ refundOwedCents, currency, reservation }) =>
      reservation && refundOwedCents
        ? [
            {
              reservationId: reservation.id,
              guestName: reservation.guestName,
              date: reservation.date.toISOString().slice(0, 10),
              refundOwedCents,
              currency,
            },
          ]
        : []
    );
  }

  /**
   * How much of `amount_refunded` the row already counts in `refundAmountCents`. A saved card was
   * only ever charged the fee, so nothing of it was.
   *
   * After {@link settleVisit} that amount is the part of the hold it let go. Stripe's docs do not
   * say whether a partial capture's released remainder is counted in `amount_refunded`, so a total
   * that reaches it is read as including it: at worst that understates a later refund in reports,
   * and never moves money.
   */
  private _plannedRefundCents(deposit: Deposit, amountRefundedCents: number): number {
    if (deposit.status !== "partial_refunded" || deposit.stripeSetupIntentId) return 0;
    const plannedCents = deposit.refundAmountCents ?? 0;
    return deposit.upgradeFeeChargedCents && amountRefundedCents < plannedCents ? 0 : plannedCents;
  }

  /**
   * Transitions deposit from `held` → `partial_refunded` with a partial Stripe
   * refund. This is a two-step Stripe mutation: capture the PaymentIntent
   * (charges the deposit), then refund the portion owed back to the guest. Used
   * for late cancellations and partial no-show fees.
   *
   * Money-safety contract (a two-step flow needs more than the single-call
   * {@link _captureAndTransition} pattern):
   *
   *  - DB-first: the row moves to `partial_refunded` before Stripe is called, so
   *    a DB failure never leaves a charged card with a stale `held` row.
   *  - Distinct idempotency keys per Stripe endpoint guarantee a retry can never
   *    return one call's cached response for the other.
   *  - If the CAPTURE fails, no money moved — roll the row back to `held` so the
   *    whole action is cleanly retryable.
   *  - If the capture SUCCEEDS but the REFUND fails, money has been captured.
   *    Rolling back to `held` would be a lie (the card is charged) and a retry
   *    would re-capture and fail. Instead the row stays `partial_refunded` and
   *    the error is surfaced; the operation is idempotently retryable end-to-end
   *    (re-running replays the cached capture and completes the refund via its
   *    idempotency key) without ever double-charging.
   *  - Re-entrant: a deposit already in `partial_refunded` (a retry after a
   *    refund failure) skips the transition/DB write and just replays the Stripe
   *    steps.
   *  - A REFUND-leg failure (capture succeeded, refund threw) is surfaced as
   *    a distinct {@link DepositRefundLegIncompleteError} — never the raw
   *    Stripe error — so callers can never mistake the row's DB-first
   *    `partial_refunded` status for proof the refund actually went out
   *    (#5722 H1).
   *  - On a re-entrant retry, Stripe's idempotency keys have a ~24h TTL:
   *    past that window, replaying the capture call against an intent that
   *    already moved to `succeeded` fails with `payment_intent_unexpected_state`
   *    instead of returning the cached response, and replaying the refund
   *    call could otherwise double-refund. Both Stripe calls are guarded on
   *    retry by checking ground truth (retrieve / already-refunded amount)
   *    first and skipping the call when it's already done (#5722 H2).
   */
  async refundPartial(
    depositId: string,
    refundAmountCents: number,
    actor: ReservationEventActor = SYSTEM_ACTOR,
    upgradeFeeChargedCents?: number
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);

    // Validate at the trust boundary — never refund more than was deposited,
    // and reject negatives. (Zero is allowed: a 100%-fee partial still captures.)
    if (refundAmountCents < 0 || refundAmountCents > deposit.amountCents) {
      throw new Error(
        `Invalid partial refund amount ${refundAmountCents} for deposit ${depositId} (deposit is ${deposit.amountCents} cents)`
      );
    }

    // Re-entry guard: a retry after a refund failure arrives already in
    // `partial_refunded`. Only transition + write the row when coming from `held`.
    let updated = deposit;
    let didTransition = false;
    if (deposit.status !== "partial_refunded") {
      transitionDeposit(deposit.status, "partial_refunded"); // throws if invalid

      const feeAmountCents = deposit.amountCents - refundAmountCents;

      // Atomic compare-and-swap: only update if the row is still in the observed
      // status. count === 0 means another concurrent transition won the race.
      const count = await this._casWithEvent(
        depositId,
        deposit.status,
        {
          status: "partial_refunded",
          refundedAt: new Date(),
          feeAmountCents,
          refundAmountCents,
          ...(upgradeFeeChargedCents ? { upgradeFeeChargedCents } : {}),
        },
        actor
      );

      if (count === 0) {
        throw new DepositConcurrentUpdateError(depositId, "refundPartial");
      }

      // Fetch the updated row to return consistent state.
      updated = await this._requireDeposit(depositId);
      didTransition = true;
    }

    if (deposit.stripeSetupIntentId) {
      // SetupIntent card-on-file (#12870): nothing has been charged yet, so a partial fee
      // simply charges the owed fee off-session in a single PaymentIntent — never capture-all
      // + refund. Branching on `stripeSetupIntentId` before `stripePaymentIntentId` also keeps
      // a retry after the off-session PI was saved from issuing a spurious partial refund.
      const feeAmountCents = didTransition
        ? deposit.amountCents - refundAmountCents
        : (deposit.feeAmountCents ?? deposit.amountCents - refundAmountCents);

      if (feeAmountCents > 0) {
        if (deposit.stripePaymentIntentId) {
          let intent: { status: string };
          try {
            intent = await this.stripe.retrievePaymentIntent(deposit.stripePaymentIntentId);
          } catch (error) {
            throw new DepositCaptureAmbiguousError(depositId, "unknown", error);
          }
          if (intent.status !== "succeeded") {
            throw new DepositCaptureAmbiguousError(
              depositId,
              intent.status,
              new Error(`Off-session charge ${deposit.stripePaymentIntentId} is ${intent.status}`)
            );
          }
        } else {
          const paymentIntentId = await this._chargeSetupIntentOffSession(
            deposit,
            feeAmountCents,
            "partial_refunded",
            "refundedAt",
            "refundPartial",
            `${depositId}:refundPartial:offsession:${feeAmountCents}`,
            didTransition
          );
          return { ...updated, stripePaymentIntentId: paymentIntentId };
        }
      }
      return updated;
    }

    // The visit was completed meanwhile and its fee captured, which already released the rest:
    // refunding that part again would come out of the fee (#14805).
    if (!didTransition && deposit.upgradeFeeChargedCents) {
      throw new DepositConcurrentUpdateError(depositId, "refundPartial");
    }

    if (deposit.stripePaymentIntentId) {
      const captureKey = `${depositId}:refundPartial`;
      const refundKey = `${depositId}:refundPartial:refund`;

      // On a re-entrant retry, verify ground truth before replaying either
      // Stripe call — the idempotency keys above are only guaranteed valid
      // for ~24h, and replaying a capture against an intent that already
      // moved to `succeeded` fails with `payment_intent_unexpected_state`
      // rather than returning the cached response (#5722 H2).
      let captureConfirmedSucceeded = false;
      let preCheckIntentStatus: string | null = null;
      if (!didTransition) {
        try {
          const intent = await this.stripe.retrievePaymentIntent(deposit.stripePaymentIntentId);
          preCheckIntentStatus = intent.status;
          captureConfirmedSucceeded = intent.status === "succeeded";
        } catch {
          // Can't verify — fall through and let the capture call itself
          // surface whatever Stripe says (the idempotency key may still be
          // valid).
        }

        if (preCheckIntentStatus === "canceled") {
          // The authorization died before this row's capture ever landed —
          // nothing was ever charged and nothing ever will be. Write off
          // rather than attempting a doomed capture replay (#5722 R5 LOW-2).
          await this._writeOffUncollectable(depositId, "partial_refunded", "refundedAt").catch(
            () => {}
          );
          throw new DepositWrittenOffUncollectableError(depositId);
        }
      }

      // Capture the full hold first. If this fails, verify via retrieve and
      // reconcile (roll back / write off / keep) through the same helper
      // `apply`/`forfeit` use (#5719 M3) — never trust the error's own
      // retriable classification.
      if (!captureConfirmedSucceeded) {
        try {
          await this.stripe.capturePaymentIntent(deposit.stripePaymentIntentId, captureKey);
        } catch (error) {
          // Only reconcile if THIS invocation transitioned the row. On a
          // re-entrant retry (already `partial_refunded`), the card was
          // captured on the first attempt — touching the row here would
          // corrupt state (e.g. roll back a held row while the card is
          // actually captured). The same idempotency key makes the capture
          // retry safe without any DB reconciliation on this invocation.
          //
          // If `_reconcileCaptureFailure` confirms the capture actually
          // landed despite the thrown error (a dropped connection after the
          // request reached Stripe), fall through to the refund leg below
          // instead of rethrowing — rethrowing here would leave the row
          // `partial_refunded` with the guest's remainder never sent, a gap
          // in the original H1/H2 fixes (stripe-flow-reviewer addendum).
          if (didTransition) {
            captureConfirmedSucceeded = await this._reconcileCaptureFailure(
              depositId,
              deposit.stripePaymentIntentId,
              "partial_refunded",
              "refundedAt",
              error
            );
          }
          if (!captureConfirmedSucceeded) {
            if (didTransition) {
              throw error;
            }
            // Re-entrant retry (!didTransition): a PRIOR invocation already
            // wrote this row to partial_refunded DB-first, which structurally
            // rules out "capture never happened" — a confirmed never-happened
            // case would already have been rolled back to `held` by that
            // prior invocation's own reconciliation. So this replay failure
            // can only mean ambiguous or already-succeeded-elsewhere, never
            // "nothing was charged". Throwing the raw error here previously
            // surfaced a misleading "could not process the deposit" message
            // even though the card was almost certainly already charged
            // (#5722 R4 LOW-1).
            throw new DepositCaptureAmbiguousError(
              depositId,
              preCheckIntentStatus ?? "unknown",
              error
            );
          }
        }
      }

      // Refund the guest's portion. The card is now captured; a failure here
      // must NOT roll back to `held` (that would re-capture on retry). Surface
      // a distinct error and leave the row `partial_refunded` — retry is
      // idempotent (#5722 H1).
      if (refundAmountCents > 0) {
        let ourRefundAmountCents = 0;
        let toRefundCents = refundAmountCents;
        let failedRefunds = 0;
        if (!didTransition) {
          // Same TTL concern as the capture leg above: a replayed refund call
          // past the key's expiry could otherwise double-refund (#5722 H2).
          // If ground truth itself can't be verified, fail CLOSED rather than
          // assuming "not yet refunded" and replaying — that default risks a
          // double refund past the TTL, so the verify failure is surfaced as
          // its own incomplete-leg error and createPartialRefund is never
          // called on this path (#5722 R4 HIGH-1).
          try {
            const ourRefund = await this.stripe.findDepositRefund(
              deposit.stripePaymentIntentId,
              depositId
            );
            ourRefundAmountCents = ourRefund?.amount ?? 0;
            if (ourRefundAmountCents < refundAmountCents) {
              // A refund staff made in the Stripe dashboard since counts toward this one, as in
              // `refundCaptured`: otherwise the guest is paid twice, or Stripe refuses more than
              // is left on every retry (#15105).
              const charge = await this.stripe.getChargeAmounts(deposit.stripePaymentIntentId);
              toRefundCents =
                Math.min(refundAmountCents, charge.capturedCents) -
                charge.refundedCents -
                (deposit.refundSettledCents ?? 0);
              failedRefunds = await this.stripe.countFailedDepositRefunds(
                deposit.stripePaymentIntentId,
                depositId,
                "refundPartial"
              );
            }
          } catch (error) {
            throw new DepositRefundLegIncompleteError(depositId, error);
          }
        }

        if (ourRefundAmountCents < refundAmountCents && toRefundCents > 0) {
          // Stripe answers a repeated key with its earlier reply, so a new amount, or a retry after
          // a refund the bank rejected (#15128), needs a new one.
          const isRepeat = toRefundCents === refundAmountCents && failedRefunds === 0;
          const failedPart = failedRefunds > 0 ? `:${failedRefunds}` : "";
          const paymentIntentId = deposit.stripePaymentIntentId;
          try {
            await this.sendOwedRefund(deposit, () =>
              this.stripe.createPartialRefund(
                paymentIntentId,
                toRefundCents,
                depositId,
                isRepeat ? refundKey : `${refundKey}:${toRefundCents}${failedPart}`
              )
            );
          } catch (error) {
            if (error instanceof DepositConcurrentUpdateError) throw error;
            throw new DepositRefundLegIncompleteError(depositId, error);
          }
        }
      }
    }

    return updated;
  }

  /**
   * Re-verifies a deposit ALREADY sitting at a capture-based terminal status
   * (`forfeited`/`applied`) whose underlying Stripe capture was never
   * confirmed. `_reconcileCaptureFailure` can leave a row at exactly this
   * optimistic status without proof — the {@link DepositCaptureAmbiguousError}
   * case (#5722 M3) — so a later retry (staff re-attempting a no-show or
   * cancellation) must not trust that DB status alone before writing a final
   * reservation status on top of it; an unconfirmed or dead capture would
   * otherwise become a ghost charge no webhook or future retry can ever catch
   * (#5722 R4 MED-1). Re-derives ground truth from Stripe directly:
   *
   *  - `succeeded` — the capture landed; nothing further to do.
   *  - `canceled` — the authorization died before anything captured; nothing
   *    was ever charged and nothing ever will be. Write the row off as
   *    `uncollectable` rather than failing forever (#5722 R5 LOW-2).
   *  - `requires_capture` — nothing was ever charged. Re-capturing here
   *    charges money, so it is ONLY safe when `allowRecapture` is true AND
   *    `fromStatus` is `forfeited` — the single case where the retry is
   *    provably the SAME operation that produced this status (a no-show
   *    retry replaying its own `${depositId}:forfeit` key; forfeit always
   *    means "capture the full deposit", so there is no policy this retry
   *    could get wrong). Every other case — ANY cancel (staff waives fees
   *    and refunds in full; a free-window guest cancel refunds in full; a
   *    guest cancel past the boundary may only owe a partial fee) touching a
   *    `forfeited` row, or ANY retry touching an `applied` row (only ever set
   *    by the separate staff `/deposits/:id/capture` route, never by a
   *    no-show or cancel) — would charge money a policy this retry isn't
   *    itself evaluating actually called for (#5722 R5 MED-1, re-opens the
   *    #5719 item-6 partial-fee guarantee if violated). CAS-roll the row back
   *    to `held` instead, so the caller can re-derive the correct action from
   *    a clean slate — but only once the row's capture timestamp is older
   *    than {@link ROLLBACK_SAFETY_WINDOW_MS}: a `requires_capture` read on
   *    its own doesn't prove the original attempt is finished, so a rollback
   *    that fires too early risks racing an in-flight capture that lands
   *    moments later on top of a retry's own action (#5744 MEDIUM-A). It is
   *    the caller's responsibility to only ever pass `allowRecapture: true`
   *    when it has independently proven this retry is the SAME operation
   *    that produced `forfeited` — e.g. by checking a persisted forfeit
   *    origin (#5744 LOW-A) — not merely that the status happens to match.
   *    A `requires_capture` read too recent to roll back safely reports
   *    `"in-flight"` (retryable — see {@link ROLLBACK_SAFETY_WINDOW_MS}), and
   *    a rollback whose CAS matches zero rows (a concurrent transition
   *    already moved the row) reports `"concurrent"` — both distinct from
   *    `"failed"`, which is reserved for genuinely unrecoverable-by-retry
   *    cases (#5744 stripe-flow-reviewer follow-up).
   *  - anything else (a non-terminal status, the re-capture itself throwing,
   *    or the verification retrieve itself throwing) is never guessed at —
   *    fails closed so the caller aborts rather than reporting a completion
   *    Stripe never confirmed.
   *
   * A deposit with no `stripePaymentIntentId` (a manual, non-Stripe deposit)
   * has nothing to verify against Stripe and is reported `succeeded` outright.
   */
  async verifyCaptureCompleted(
    depositId: string,
    fromStatus: "applied" | "forfeited" | "partial_refunded",
    timestampField: "appliedAt" | "forfeitedAt" | "refundedAt",
    allowRecapture: boolean
  ): Promise<
    | "succeeded"
    | "recaptured"
    | "rolled-back-to-held"
    | "uncollectable"
    | "in-flight"
    | "concurrent"
    | "failed"
  > {
    const deposit = await this._requireDeposit(depositId);
    if (!deposit.stripePaymentIntentId) {
      if (!deposit.stripeSetupIntentId) {
        return "succeeded";
      }
      // SetupIntent off-session deposit whose prior charge attempt left no PI id persisted
      // (ambiguous transport failure). Only a no-show retry replaying its own deterministic
      // forfeit idempotency key is safe to replay; anything else fails closed.
      if (
        allowRecapture &&
        fromStatus === "forfeited" &&
        deposit.stripeCustomerId &&
        deposit.stripePaymentMethodId
      ) {
        try {
          const charged = await this.stripe.chargeOffSession({
            amountCents: deposit.amountCents,
            currency: deposit.currency,
            customerId: deposit.stripeCustomerId,
            paymentMethodId: deposit.stripePaymentMethodId,
            ...(deposit.reservationId ? { reservationId: deposit.reservationId } : {}),
            metadata: { depositId, action: "forfeit", forfeitOrigin: "no_show" },
            idempotencyKey: `${depositId}:forfeit:offsession`,
          });
          if (charged.status !== "succeeded") {
            return "failed";
          }
          await prisma.deposit
            .update({
              where: { id: depositId },
              data: { stripePaymentIntentId: charged.id },
            })
            .catch((err: unknown) => {
              logger.error(
                { depositId, paymentIntentId: charged.id, err },
                "Off-session charge succeeded on retry but persisting stripePaymentIntentId failed"
              );
            });
          return "recaptured";
        } catch {
          return "failed";
        }
      }
      return "failed";
    }

    let intent: { status: string };
    try {
      intent = await this.stripe.retrievePaymentIntent(deposit.stripePaymentIntentId);
    } catch {
      return "failed";
    }

    if (intent.status === "succeeded") {
      return "succeeded";
    }

    if (intent.status === "canceled") {
      const count = await this._writeOffUncollectable(depositId, fromStatus, timestampField).catch(
        () => 0
      );
      return count > 0 ? "uncollectable" : "failed";
    }

    if (intent.status === "requires_capture") {
      if (allowRecapture && fromStatus === "forfeited") {
        try {
          await this.stripe.capturePaymentIntent(
            deposit.stripePaymentIntentId,
            `${depositId}:forfeit`
          );
          return "recaptured";
        } catch {
          return "failed";
        }
      }

      const capturedAt = deposit[timestampField];
      if (capturedAt == null) {
        // The row is missing the timestamp `_captureAndTransition` always
        // sets — an anomaly no amount of waiting resolves (unlike the
        // in-flight case below), so it needs manual reconciliation rather
        // than a retry (#5744 stripe-flow-reviewer follow-up).
        return "failed";
      }

      if (!isOldEnoughToRollBack(capturedAt)) {
        // A `requires_capture` read alone doesn't prove the capture attempt
        // that produced `fromStatus` has actually finished — it may simply
        // not have landed yet. This IS retryable: once the safety window
        // passes, a plain retry resolves it, so it must never be reported
        // as the same "failed" outcome as a genuine, unrecoverable problem
        // (#5744 stripe-flow-reviewer follow-up; #5744 MEDIUM-A originally
        // reported this as "failed").
        return "in-flight";
      }

      const count = await this._rollbackToHeld(depositId, fromStatus, timestampField).catch(
        () => 0
      );
      if (count === 0) {
        // A concurrent transition already moved the row off `fromStatus` —
        // an ordinary in-progress conflict, not a failure requiring manual
        // reconciliation (#5744 stripe-flow-reviewer REGRESSION fix: this
        // used to report "failed" here, losing the caller's own
        // concurrent-retry re-check).
        return "concurrent";
      }
      return "rolled-back-to-held";
    }

    return "failed";
  }

  /**
   * Transitions deposit from `held` → `forfeited`.
   * Captures the Stripe PaymentIntent (charges the card as forfeit).
   *
   * DB-first with a Stripe idempotency key; rolls back to `held` if the Stripe
   * capture fails after the DB write.
   *
   * `origin` records which flow produced the forfeit — a no-show forfeit, a
   * guest late-cancel forfeit, or the staff manual `/deposits/:id/forfeit`
   * route all call this same method. It is persisted so a later no-show retry
   * can require its own origin before treating a `forfeited` row as safe to
   * recapture at its full amount (#5744 LOW-A) — see
   * {@link verifyCaptureCompleted}'s doc comment.
   */
  async forfeit(depositId: string, origin: DepositForfeitOrigin): Promise<Deposit> {
    return this._captureAndTransition(depositId, "forfeited", "forfeitedAt", "forfeit", origin);
  }

  /**
   * Shared DB-first capture flow for the two capture-based transitions
   * (`apply` and `forfeit`). Updates the DB status first, then captures the
   * Stripe PaymentIntent with an idempotency key, rolling the DB back to `held`
   * if Stripe fails after the write. `forfeitOrigin` is only ever relevant to
   * the `forfeited` target status; `apply()` never passes it.
   */
  private async _captureAndTransition(
    depositId: string,
    targetStatus: "applied" | "forfeited",
    timestampField: "appliedAt" | "forfeitedAt",
    action: string,
    forfeitOrigin?: DepositForfeitOrigin
  ): Promise<Deposit> {
    const deposit = await this._requireDeposit(depositId);
    transitionDeposit(deposit.status, targetStatus); // throws if invalid

    // Atomic compare-and-swap: only update if the row is still in the observed
    // status. count === 0 means another concurrent transition won the race.
    const count = await this._casWithEvent(
      depositId,
      deposit.status,
      {
        status: targetStatus,
        [timestampField]: new Date(),
        ...(forfeitOrigin ? { forfeitOrigin } : {}),
      },
      SYSTEM_ACTOR
    );

    if (count === 0) {
      throw new DepositConcurrentUpdateError(depositId, action);
    }

    // Fetch the updated row to return consistent state.
    const updated = await this._requireDeposit(depositId);

    if (deposit.stripePaymentIntentId) {
      try {
        await this.stripe.capturePaymentIntent(
          deposit.stripePaymentIntentId,
          `${depositId}:${action}`
        );
      } catch (error) {
        await this._reconcileCaptureFailure(
          depositId,
          deposit.stripePaymentIntentId,
          targetStatus,
          timestampField,
          error
        );
        throw error;
      }
    } else if (deposit.stripeSetupIntentId) {
      const paymentIntentId = await this._chargeSetupIntentOffSession(
        deposit,
        deposit.amountCents,
        targetStatus,
        timestampField,
        action,
        `${depositId}:${action}:offsession`,
        true,
        forfeitOrigin
      );
      return { ...updated, stripePaymentIntentId: paymentIntentId };
    }

    return updated;
  }

  /**
   * Charges a SetupIntent-backed deposit's saved payment method off-session (#12870).
   * Persists the created `stripePaymentIntentId` BEFORE checking terminal status so an
   * async/non-succeeded PI (e.g. `processing`, `requires_action`) is never stranded from
   * webhooks or `verifyCaptureCompleted`. Rolls the DB row back to `held` ONLY when
   * `didTransition` is true and Stripe's error proves no charge landed
   * (`CAPTURE_NEVER_HAPPENED_STRIPE_TYPES`); transient or ambiguous errors leave the row
   * at `targetStatus` and throw {@link DepositCaptureAmbiguousError}.
   */
  private async _chargeSetupIntentOffSession(
    deposit: Deposit,
    amountCents: number,
    targetStatus: "applied" | "forfeited" | "partial_refunded",
    timestampField: "appliedAt" | "refundedAt" | "forfeitedAt",
    action: string,
    idempotencyKey: string,
    didTransition: boolean,
    forfeitOrigin?: DepositForfeitOrigin
  ): Promise<string> {
    if (!deposit.stripeCustomerId || !deposit.stripePaymentMethodId) {
      if (didTransition) {
        await this._rollbackToHeld(deposit.id, targetStatus, timestampField).catch(() => {});
      }
      throw new Error(
        `Deposit ${deposit.id} is missing saved customer or payment method for off-session charge`
      );
    }

    // Nothing was taken yet, and nothing can be: write it off so the visit or cancel can end (#15104).
    if (!takesDepositsIn(deposit.currency)) {
      await this._writeOffUncollectable(deposit.id, targetStatus, timestampField);
      throw new DepositWrittenOffUncollectableError(deposit.id);
    }

    let charged: { id: string; status: string };
    try {
      charged = await this.stripe.chargeOffSession({
        amountCents,
        currency: deposit.currency,
        customerId: deposit.stripeCustomerId,
        paymentMethodId: deposit.stripePaymentMethodId,
        ...(deposit.reservationId ? { reservationId: deposit.reservationId } : {}),
        metadata: {
          depositId: deposit.id,
          action,
          ...(forfeitOrigin ? { forfeitOrigin } : {}),
        },
        idempotencyKey,
      });
    } catch (error) {
      const provesChargeNeverHappened =
        error instanceof StripeOperationError &&
        CAPTURE_NEVER_HAPPENED_STRIPE_TYPES.has(error.stripeType);

      if (didTransition && provesChargeNeverHappened) {
        await this._rollbackToHeld(deposit.id, targetStatus, timestampField).catch(() => {});
        throw error;
      }

      logger.error(
        { depositId: deposit.id, targetStatus, action, err: error },
        "Off-session deposit charge failed with an unconfirmed outcome; row left at its optimistic status pending reconciliation"
      );
      throw new DepositCaptureAmbiguousError(deposit.id, "unknown", error);
    }

    // Persist the created PaymentIntent ID BEFORE inspecting status so an async PI
    // (`processing` / `requires_action`) stays linked for webhooks and retries.
    if (charged.id) {
      await prisma.deposit
        .update({
          where: { id: deposit.id },
          data: { stripePaymentIntentId: charged.id },
        })
        .catch((err: unknown) => {
          logger.error(
            { depositId: deposit.id, paymentIntentId: charged.id, err },
            "Off-session charge created a PaymentIntent but persisting stripePaymentIntentId failed"
          );
        });
    }

    if (charged.status !== "succeeded") {
      logger.error(
        {
          depositId: deposit.id,
          paymentIntentId: charged.id,
          targetStatus,
          action,
          intentStatus: charged.status,
        },
        "Off-session deposit charge did not immediately succeed; row left at its optimistic status pending reconciliation"
      );
      throw new DepositCaptureAmbiguousError(
        deposit.id,
        charged.status,
        new Error(`Off-session PaymentIntent ${charged.id} ended in status ${charged.status}`)
      );
    }

    return charged.id;
  }

  /**
   * Reconciles a capture-transition row after a capture call throws, by
   * asking Stripe for the PaymentIntent's real status rather than trusting
   * the thrown error's retriable/non-retriable classification — a
   * non-retriable error (e.g. `StripeAuthenticationError`, or the
   * `sk_test_placeholder` fallback key) does not by itself prove the capture
   * never reached Stripe's network, and a retriable one does not prove it
   * did (#5719 H2). Verifies via `retrievePaymentIntent`, but a confirmed
   * `requires_capture`/`canceled` status is only acted on when the THROWN
   * ERROR also proves no capture happened — a connection/timeout-class
   * error never does, since the request may still be in flight and could
   * land moments later (#5722 M2):
   *
   *  - `requires_capture`, with an error proving no-capture (e.g.
   *    `StripeInvalidRequestError`, `StripeCardError`, an auth error) —
   *    confirmed: the capture never landed. Roll the row back to `held` so
   *    the whole action is retryable.
   *  - `canceled`, with the same class of proving error — the authorization
   *    died (e.g. Stripe auto-canceled it after ~7 days uncaptured) before
   *    this capture could land. Nothing was ever charged and nothing ever
   *    will be: write the row off as `uncollectable` directly (bypassing the
   *    state machine, the same way {@link _rollbackToHeld} does —
   *    `uncollectable` is normally only reachable from `held`, not from the
   *    optimistic terminal status this row currently sits at).
   *  - `succeeded` — confirmed: the charge actually went through (the
   *    failure was purely in receiving our own response). The row is
   *    already correct; nothing to reconcile.
   *  - Anything else — an ambiguous transport-class error (capture may
   *    still be in flight), or a status that isn't `succeeded`/
   *    `requires_capture`/`canceled` (e.g. `processing`, `requires_action`)
   *    — is never guessed at. The row is left at its optimistic status, an
   *    error-level log records the ambiguity for manual reconciliation, and
   *    a distinct {@link DepositCaptureAmbiguousError} is thrown so callers
   *    can never mistake "kept because we don't know" for "kept because
   *    Stripe confirmed it" (#5722 M3).
   *
   * Returns `true` only when Stripe confirms `succeeded` (the capture really
   * landed) — never throws in that case, so a multi-leg caller like
   * {@link refundPartial} can fall through to its own follow-up refund leg
   * instead of rethrowing and leaving the guest's remainder unrefunded.
   * Single-leg callers (`apply`/`forfeit`, via `_captureAndTransition`) still
   * rethrow the original error themselves right after calling this, since
   * they have no follow-up leg to run and must always surface the failure.
   * In every other case this throws — the ORIGINAL capture error for the
   * confirmed-rollback/write-off cases, or {@link DepositCaptureAmbiguousError}
   * for the ambiguous case — so callers can rely on "returns normally" as the
   * one unambiguous confirmed-success signal. If the verification retrieve
   * itself throws, none of the above can be determined — rethrow the
   * original error immediately rather than masking it with a
   * retrieve-specific one, and leave the row untouched.
   */
  private async _reconcileCaptureFailure(
    depositId: string,
    stripePaymentIntentId: string,
    targetStatus: "applied" | "forfeited" | "partial_refunded",
    timestampField: "appliedAt" | "refundedAt" | "forfeitedAt",
    error: unknown
  ): Promise<boolean> {
    let intent: { status: string };
    try {
      intent = await this.stripe.retrievePaymentIntent(stripePaymentIntentId);
    } catch {
      throw error;
    }

    const provesCaptureNeverHappened =
      error instanceof StripeOperationError &&
      CAPTURE_NEVER_HAPPENED_STRIPE_TYPES.has(error.stripeType);

    if (provesCaptureNeverHappened && intent.status === "requires_capture") {
      await this._rollbackToHeld(depositId, targetStatus, timestampField).catch(() => {});
      throw error;
    }

    if (provesCaptureNeverHappened && intent.status === "canceled") {
      await this._writeOffUncollectable(depositId, targetStatus, timestampField).catch(() => {});
      throw error;
    }

    if (intent.status === "succeeded") {
      return true;
    }

    logger.error(
      { depositId, targetStatus, action: timestampField, intentStatus: intent.status, err: error },
      "Deposit capture failed and Stripe's PaymentIntent status is not confirmed; row left at its optimistic status pending manual reconciliation"
    );
    throw new DepositCaptureAmbiguousError(depositId, intent.status, error);
  }

  /**
   * Reconciles `refund()`'s Stripe `cancelPaymentIntent` failure against the
   * PaymentIntent's real status, rather than assuming the worst case
   * (rollback to `held`) unconditionally — the same class of ambiguous-Stripe-
   * error problem the capture paths already solve via
   * {@link _reconcileCaptureFailure} (#5753).
   *
   * `refund()` is DB-first: the row is already written to `refunded` before
   * this runs, so every branch below decides whether to UNDO that write,
   * never whether to make it.
   *
   *  - retrieve confirms `canceled` — the cancel actually succeeded; only
   *    our response was lost. The row is already correct at `refunded`, so
   *    this returns normally: the operation's goal was achieved.
   *  - anything else — `requires_capture`, `succeeded`/`processing`, any
   *    other status, or the retrieve itself failing — roll back to `held`
   *    and throw. Keeping `refunded` without proof would mislabel a live hold
   *    (e.g. an egress outage failing both calls) or captured money, and
   *    `refunded` is terminal, so nothing would ever correct it. `held` is
   *    the recoverable state: if Stripe did cancel after all (our request
   *    landed despite the error, and its `payment_intent.canceled` webhook
   *    already no-op'd against `refunded`), the next refund() retrieves
   *    `canceled` and settles at `refunded`, and the next forfeit/apply
   *    writes the row off as `uncollectable`. `succeeded`/`processing` throw
   *    {@link DepositAlreadyCapturedError} so callers can tell captured money
   *    apart from a retryable failure.
   */
  private async _reconcileCancelFailure(
    depositId: string,
    stripePaymentIntentId: string,
    error: unknown
  ): Promise<void> {
    let intent: { status: string };
    try {
      intent = await this.stripe.retrievePaymentIntent(stripePaymentIntentId);
    } catch (retrieveError) {
      logger.error(
        { depositId, action: "refund", err: error, retrieveErr: retrieveError },
        "Deposit refund's Stripe cancel failed and the PaymentIntent could not be retrieved to verify; rolling back to held"
      );
      await this._rollbackRefundToHeld(depositId);
      throw error;
    }

    if (intent.status === "canceled") {
      return;
    }

    await this._rollbackRefundToHeld(depositId);

    if (intent.status === "succeeded" || intent.status === "processing") {
      throw new DepositAlreadyCapturedError(depositId, stripePaymentIntentId, intent.status, error);
    }
    throw error;
  }

  /** Undo refund()'s DB-first write; a failed rollback is logged, never swallowed silently. */
  private async _rollbackRefundToHeld(depositId: string): Promise<void> {
    await this._rollbackToHeld(depositId, "refunded", "refundedAt").catch(
      (rollbackError: unknown) => {
        logger.error(
          { depositId, action: "refund", err: rollbackError },
          "Deposit refund rollback to held failed; row left at refunded pending manual reconciliation"
        );
      }
    );
  }

  /**
   * Writes a deposit off as `uncollectable` after a capture attempt confirms
   * the authorization is permanently dead, bypassing the state machine (the
   * row is currently at an optimistic terminal status, e.g. `forfeited`, not
   * `held`) the same way {@link _rollbackToHeld} does.
   *
   * Compare-and-swap on `fromStatus`: only writes if the row is still at the
   * status this reconciliation observed. A concurrent write beating this one
   * (count === 0) is logged, and the CAS count is returned rather than
   * swallowed — most callers still discard it via `.catch(() => 0)` (a
   * failure here is not itself fatal to whatever the caller was already
   * doing), but {@link verifyCaptureCompleted} uses the count to avoid
   * reporting `uncollectable` when nothing was actually written (#5744
   * LOW-C). `feeAmountCents`/`refundAmountCents` are only ever set by
   * `refundPartial`, so they're cleared here too when writing off a
   * `partial_refunded` row — otherwise they'd stay stale on a deposit that
   * never ends up charging or refunding anything (#5722 LOW). `forfeitOrigin`
   * is cleared unconditionally too: the row is no longer `forfeited`, so a
   * stale origin must not survive to mislead a future recapture decision
   * (#5744 stripe-flow-reviewer follow-up).
   */
  private async _writeOffUncollectable(
    depositId: string,
    fromStatus: "applied" | "forfeited" | "partial_refunded",
    timestampField: "appliedAt" | "refundedAt" | "forfeitedAt"
  ): Promise<number> {
    const count = await this._casWithEvent(
      depositId,
      fromStatus,
      {
        status: "uncollectable",
        uncollectableAt: new Date(),
        [timestampField]: null,
        forfeitOrigin: null,
        ...(fromStatus === "partial_refunded"
          ? { feeAmountCents: null, refundAmountCents: null, upgradeFeeChargedCents: null }
          : {}),
      },
      SYSTEM_ACTOR
    );

    if (count === 0) {
      logger.error(
        { depositId, fromStatus, action: "writeOffUncollectable" },
        "Deposit write-off to uncollectable lost a concurrent-update race; row was not at the expected status"
      );
    }
    return count;
  }

  /**
   * Rolls a deposit back to `held` after a Stripe failure, clearing the
   * transition timestamp so the row stays consistent and the action is
   * retryable.
   *
   * Compare-and-swap on `fromStatus`, mirroring {@link _writeOffUncollectable}
   * — see its doc comment for why a lost race logs instead of throwing, why
   * `partial_refunded` also clears the fee/refund fields (#5722 M1, LOW), and
   * why `forfeitOrigin` is cleared unconditionally (#5744 stripe-flow-reviewer
   * follow-up).
   */
  private async _rollbackToHeld(
    depositId: string,
    fromStatus: "applied" | "forfeited" | "partial_refunded" | "refunded",
    timestampField: "appliedAt" | "refundedAt" | "forfeitedAt"
  ): Promise<number> {
    const count = await this._casWithEvent(
      depositId,
      fromStatus,
      {
        status: "held",
        [timestampField]: null,
        forfeitOrigin: null,
        ...(fromStatus === "partial_refunded"
          ? { feeAmountCents: null, refundAmountCents: null, upgradeFeeChargedCents: null }
          : {}),
      },
      SYSTEM_ACTOR
    );

    if (count === 0) {
      logger.error(
        { depositId, fromStatus, action: "rollbackToHeld" },
        "Deposit rollback to held lost a concurrent-update race; row was not at the expected status"
      );
    }
    return count;
  }

  /**
   * The one place a deposit status compare-and-swap runs: the CAS and its
   * `deposit_transition` event share one venue-scoped transaction, so a
   * transition never exists without its history row. A lost CAS
   * (`count === 0`) writes no event. Returns the CAS's `count`.
   */
  private async _casWithEvent(
    depositId: string,
    fromStatus: DepositStatus,
    data: Prisma.DepositUpdateManyMutationInput & { status: DepositStatus },
    actor: ReservationEventActor,
    extraWhere?: Prisma.DepositWhereInput
  ): Promise<number> {
    const venueId = getCurrentVenueId();
    return inVenueTransaction(prisma, venueId, async (tx) => {
      // Undoing a charged upgrade fee clears it, so history needs it read first (#14930).
      const undone =
        data.upgradeFeeChargedCents === null
          ? await tx.deposit.findUnique({
              where: { id: depositId },
              select: { upgradeFeeChargedCents: true },
            })
          : null;
      const { count } = await tx.deposit.updateMany({
        where: { id: depositId, status: fromStatus, ...extraWhere },
        data,
      });
      if (count > 0) {
        const { reservationId } = await tx.deposit.findUniqueOrThrow({
          where: { id: depositId },
          select: { reservationId: true },
        });
        // A deposit still on its hold (ADR-040) has no reservation to hang an event on.
        if (reservationId !== null) {
          await recordReservationEvent(tx, {
            reservationId,
            venueId,
            kind: "deposit_transition",
            actor,
            from: {
              depositStatus: fromStatus,
              ...(undone?.upgradeFeeChargedCents
                ? { upgradeFeeChargedCents: undone.upgradeFeeChargedCents }
                : {}),
            },
            to: {
              depositStatus: data.status,
              ...(typeof data.upgradeFeeChargedCents === "number"
                ? { upgradeFeeChargedCents: data.upgradeFeeChargedCents }
                : {}),
            },
          });
        }
      }
      return count;
    });
  }

  /**
   * Looks up an existing guest's `stripeCustomerId` within the venue (by guestId,
   * email, or phone) so SetupIntent attaches to the guest's durable Stripe customer
   * when one already exists (#12870).
   */
  async findGuestStripeCustomer(
    venueId: string,
    contact: { guestId?: string | null; email?: string; phone?: string }
  ): Promise<{ guestId: string; stripeCustomerId: string | null } | null> {
    if (contact.guestId) {
      const guest = await prisma.guest.findFirst({
        where: { id: contact.guestId, venueId },
        select: { id: true, stripeCustomerId: true },
      });
      if (guest) return { guestId: guest.id, stripeCustomerId: guest.stripeCustomerId };
    }
    if (contact.email) {
      const guest = await prisma.guest.findFirst({
        where: { venueId, email: sameEmail(contact.email) },
        select: { id: true, stripeCustomerId: true },
      });
      if (guest) return { guestId: guest.id, stripeCustomerId: guest.stripeCustomerId };
    }
    if (contact.phone) {
      const guest = await prisma.guest.findUnique({
        where: { venueId_phone: { venueId, phone: contact.phone } },
        select: { id: true, stripeCustomerId: true },
      });
      if (guest) return { guestId: guest.id, stripeCustomerId: guest.stripeCustomerId };
    }
    return null;
  }

  /**
   * The guest's saved off-session payment method for THIS venue (#13694, matching #13487). Both the
   * guest's Stripe customer and the deposit that saved the method must belong to `venueId`, so a
   * customer or card saved at another venue is never reused. Only a card saved on a booking made
   * with the profile's own email counts.
   */
  async findGuestSavedPaymentMethod(
    venueId: string,
    guestId: string
  ): Promise<{ customerId: string; paymentMethodId: string } | null> {
    const guest = await prisma.guest.findFirst({
      where: { id: guestId, venueId },
      select: { stripeCustomerId: true, email: true },
    });
    if (!guest?.stripeCustomerId || !guest.email) return null;
    // Compared here, not in the query: Prisma's insensitive match reads `_` and `%` as wildcards.
    const candidates = await prisma.deposit.findMany({
      where: {
        stripeCustomerId: guest.stripeCustomerId,
        stripePaymentMethodId: { not: null },
        reservation: { venueId, guestId },
      },
      orderBy: { createdAt: "desc" },
      select: { stripePaymentMethodId: true, reservation: { select: { guestEmail: true } } },
    });
    const saved = candidates.find((deposit) =>
      isProfileEmail(guest.email, deposit.reservation?.guestEmail)
    );
    return saved?.stripePaymentMethodId
      ? { customerId: guest.stripeCustomerId, paymentMethodId: saved.stripePaymentMethodId }
      : null;
  }

  /**
   * Persists a newly created Stripe customer ID on an existing guest row if not already set.
   */
  async linkGuestStripeCustomer(guestId: string, stripeCustomerId: string): Promise<void> {
    await prisma.guest.updateMany({
      where: { id: guestId, stripeCustomerId: null },
      data: { stripeCustomerId },
    });
  }

  /**
   * Ensures or creates a Stripe customer for a guest.
   * Returns the Stripe customer ID.
   */
  async ensureStripeCustomer(guestId: string, email?: string, name?: string): Promise<string> {
    const guest = await prisma.guest.findUnique({ where: { id: guestId } });

    if (guest?.stripeCustomerId) {
      return guest.stripeCustomerId;
    }

    const customer = await this.stripe.createCustomer({
      email,
      name,
      metadata: { guestId },
    });

    const { count } = await prisma.guest.updateMany({
      where: { id: guestId, stripeCustomerId: null },
      data: { stripeCustomerId: customer.id },
    });

    if (count === 0) {
      const latest = await prisma.guest.findUnique({
        where: { id: guestId },
        select: { stripeCustomerId: true },
      });
      if (latest?.stripeCustomerId) {
        return latest.stripeCustomerId;
      }
    }

    return customer.id;
  }

  private async _requireDeposit(id: string): Promise<Deposit> {
    const deposit = await prisma.deposit.findUnique({ where: { id } });
    if (!deposit) {
      throw new DepositNotFoundError(id);
    }
    return deposit;
  }
}

// Re-export error class from state machine for convenience
export { DepositTransitionError };

/**
 * Calculates the deposit amount in cents for a reservation.
 *
 * Delegates to the shared {@link quoteDeposit} pricing rule in
 * `@mbe/cancellation-policy` — the same function the booking widget calls to
 * display the amount, so the guest never sees a different number than what
 * Stripe authorizes.
 *
 * `venue.depositType` is typed loosely (`string | null`) here to match the
 * Prisma-raw venue shape callers pass in; the DB column is a Postgres enum
 * (`flat` | `per_person`) so the cast below is safe for real data.
 */
export interface CalculateDepositAmountOptions {
  /** Whether the venue's base deposit policy applies (false when only a table upgrade fee is owed). */
  baseApplies?: boolean;
  /** Optional flat seat-selection upgrade fee in cents (#12876). */
  tableUpgradeFeeCents?: number | null;
}

export function calculateDepositAmount(
  venue: { depositType: string | null; depositAmountCents: number | null },
  partySize: number,
  options?: CalculateDepositAmountOptions
): number {
  const upgradeFeeCents = options?.tableUpgradeFeeCents ?? 0;
  if (!Number.isInteger(upgradeFeeCents) || upgradeFeeCents < 0) {
    throw new Error(
      `Invalid table upgrade fee: tableUpgradeFeeCents must be a non-negative integer (got ${upgradeFeeCents})`
    );
  }
  const baseApplies = options?.baseApplies ?? true;
  const baseAmountCents = baseApplies
    ? quoteDeposit(
        {
          depositType: venue.depositType as DepositType | null,
          amountCents: venue.depositAmountCents,
        },
        partySize
      )
    : 0;
  return baseAmountCents + upgradeFeeCents;
}
