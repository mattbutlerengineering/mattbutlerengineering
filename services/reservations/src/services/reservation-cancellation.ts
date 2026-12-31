import type { FastifyBaseLogger } from "fastify";
import type { Reservation } from "@mbe/types";
import type { Deposit } from "../generated/prisma/index.js";
import type { StaffRefusalCode } from "./booking-refusal.js";
import { reservationService } from "./reservation.js";
import { SYSTEM_ACTOR, type ReservationEventActor } from "./reservation-events.js";
import { cancelEventTable } from "./event-table-cancellation.js";
import { partyCame } from "./party-came.js";
import { venueService } from "./venue.js";
import { revokeInvitesForReservation } from "./reservation-invite.js";
import {
  type DepositService,
  DepositCaptureAmbiguousError,
  DepositRefundLegIncompleteError,
  DepositWrittenOffUncollectableError,
  DepositConcurrentUpdateError,
  DepositTransitionError,
} from "./deposit.js";
import { acceptedTermsForReservation, withAcceptedTerms } from "./accepted-event-terms.js";
import { evaluateCancellationFee } from "./cancellation-policy.js";
import { transitionReservation, ReservationTransitionError } from "./reservation-state-machine.js";
import type { CancelInitiator } from "../transitions/ports.js";

export interface CancelReservationDeps {
  logger: FastifyBaseLogger;
  deposits: DepositService;
  /**
   * Best-effort automated cancellation backfill hook (#12877). Runs only after
   * the reservation is committed as CANCELLED; failures are logged and never
   * fail the cancellation.
   */
  onCancelledBackfill?: (reservation: Reservation) => Promise<unknown>;
}

/**
 * Who initiated the cancellation — drives deposit fee policy. Owned by the
 * reservation-transitions ports, which carry it to the cancellation email.
 */
export type { CancelInitiator } from "../transitions/ports.js";

export interface CancelReservationOptions {
  /**
   * Defaults to "guest". Staff cancels waive any cancellation fee and refund
   * a `held` deposit in full rather than evaluating the guest-facing policy —
   * staff are cancelling on the venue's behalf, so the guest's deposit is
   * never partially kept or forfeited.
   */
  initiator?: CancelInitiator;
  cancellationReason?: string;
  cancellationNote?: string;
  /** Who is cancelling, for the reservation event log. Separate from `initiator`. */
  actor?: ReservationEventActor;
}

export type CancelReservationResult =
  | {
      success: true;
      reservation: Reservation;
      /** One table of a Big Table event was cancelled and the event goes on (#14343). */
      eventContinues?: true;
    }
  | { success: false; status: 409; code: StaffRefusalCode; title: string; detail: string }
  | { success: false; status: 500; title: string; detail: string };

const DEPOSIT_FAILURE_RESULT: CancelReservationResult = {
  success: false,
  status: 500,
  title: "Cancellation Failed",
  detail: "Could not process the deposit refund. The reservation was not cancelled.",
};

/** Which Stripe money-move ran against the deposit during resolution. */
type DepositStripeOp = "refund" | "forfeit" | "refund_partial" | "apply";

/**
 * What {@link resolveDeposit} did to the deposit, so a later status-write
 * failure can name the already-moved money for reconciliation. `null` means no
 * money moved (no deposit, or a deposit not in a resolvable state).
 */
type ResolvedDeposit = { depositId: string; stripeOp: DepositStripeOp };

type ResolveDepositOutcome =
  { ok: false; failure: CancelReservationResult } | { ok: true; resolved: ResolvedDeposit | null };

/**
 * The final status write failed AFTER the deposit was already resolved against
 * Stripe (e.g. a concurrent status change during the round trip made the
 * CANCELLED transition invalid, so `reservationService.update` rethrows
 * `ReservationTransitionError`). Money moved but the reservation status did
 * not: a divergence needing manual reconciliation, so this is a distinct
 * 500-class result rather than a bare 409 that reads as a harmless conflict.
 */
const DEPOSIT_RESOLVED_STATUS_WRITE_FAILED_RESULT: CancelReservationResult = {
  success: false,
  status: 500,
  title: "Cancellation Incomplete",
  detail:
    "The deposit was resolved but the reservation status could not be updated. This requires manual reconciliation.",
};

/**
 * A deposit capture whose Stripe outcome could not be confirmed (#5722 M3),
 * covering two distinct retry shapes, both mirroring `reservation-no-show.ts`:
 *
 *  - A prior attempt left the deposit at a capture-based terminal status
 *    (`forfeited`/`applied`) that was never confirmed, and this retry's own
 *    {@link DepositService.verifyCaptureCompleted} check couldn't verify it
 *    either (#5722 R4 MED-1).
 *  - A re-entrant `partial_refunded` capture-leg replay couldn't confirm
 *    itself — the card was almost certainly already charged (this row only
 *    reaches `partial_refunded` via a prior successful DB-first transition),
 *    so {@link DEPOSIT_FAILURE_RESULT}'s "could not process the deposit
 *    refund" wording would misleadingly suggest nothing happened (#5722 R4
 *    LOW-1).
 *
 * Cancelling anyway in either case would risk a ghost charge.
 */
const DEPOSIT_CAPTURE_UNVERIFIED_RESULT: CancelReservationResult = {
  success: false,
  status: 500,
  title: "Cancellation Incomplete",
  detail:
    "A previous deposit capture could not be verified with Stripe. This requires manual reconciliation before cancelling.",
};

/**
 * `refundPartial`'s capture leg succeeded but its refund leg failed — the
 * guest was charged the full deposit but never received the promised
 * partial refund. Mirrors `reservation-no-show.ts`'s identical result.
 */
const DEPOSIT_REFUND_LEG_INCOMPLETE_RESULT: CancelReservationResult = {
  success: false,
  status: 500,
  title: "Cancellation Incomplete",
  detail:
    "The deposit was captured but the guest's refund could not be completed. This requires manual reconciliation or a retry.",
};

/**
 * This invocation lost the deposit-transition race to a concurrent request
 * that is still in flight — the rollback-to-held retry (#5722 R5 MED-1)
 * found the row already moved on by someone else. This is an in-progress
 * conflict, not a failure: the winning request is still working, and
 * retrying should succeed once it finishes. Mirrors
 * `reservation-no-show.ts`'s identical `DEPOSIT_CONCURRENT_RETRY_RESULT`.
 */
const DEPOSIT_CONCURRENT_RETRY_RESULT: CancelReservationResult = {
  success: false,
  status: 409,
  code: "booking-busy",
  title: "Conflict",
  detail: "Another request is already processing this cancellation. Please retry.",
};

/**
 * A `requires_capture` read on a previously-ambiguous deposit is too recent
 * to prove the underlying capture attempt has finished
 * (`verifyCaptureCompleted`'s `"in-flight"` outcome — see its doc comment on
 * the `ROLLBACK_SAFETY_WINDOW_MS` safety window in `deposit.ts`). Unlike
 * {@link DEPOSIT_CAPTURE_UNVERIFIED_RESULT}, this is retryable, not a
 * permanent failure: once the window passes, a plain retry resolves it, so
 * it must never be reported as needing manual reconciliation (#5744
 * stripe-flow-reviewer follow-up).
 */
const DEPOSIT_CAPTURE_IN_FLIGHT_RESULT: CancelReservationResult = {
  success: false,
  status: 409,
  code: "payment-settling",
  title: "Conflict",
  detail:
    "A previous deposit capture attempt may still be settling with Stripe. Please retry in a few minutes.",
};

/**
 * Maps a `resolveHeldDeposit` Stripe-call failure to the result it should
 * surface. A lost deposit-level CAS/state-machine race
 * (`DepositConcurrentUpdateError`/`DepositTransitionError`) means this
 * invocation never touched Stripe — the winning concurrent request is still
 * working and owns reconciliation — so it is an ordinary in-progress
 * conflict, not a permanent failure; logging it at `error` alongside a real
 * Stripe/DB failure previously mapped it to a 500 (#5744 LOW-B).
 */
function classifyDepositFailure(
  err: unknown,
  reservation: Reservation,
  depositId: string,
  logger: FastifyBaseLogger,
  message: string
): CancelReservationResult {
  if (err instanceof DepositConcurrentUpdateError || err instanceof DepositTransitionError) {
    logger.warn(
      { err, reservationId: reservation.id, depositId },
      "Lost the deposit-transition race on cancellation; the winning request owns reconciliation"
    );
    return DEPOSIT_CONCURRENT_RETRY_RESULT;
  }
  logger.error({ err, reservationId: reservation.id, depositId }, message);
  return DEPOSIT_FAILURE_RESULT;
}

/**
 * Resolves a `held` deposit against the cancellation policy — staff cancels
 * waive fees and refund in full, guest cancels evaluate the venue's
 * cancellation-fee policy against the current clock. Factored out of
 * `resolveDeposit` so the `rolled-back-to-held` retry sub-path (#5722 R5
 * MED-1) can re-run this SAME logic fresh, exactly as if the deposit started
 * `held`, rather than duplicating it.
 */
async function resolveHeldDeposit(
  deposit: Deposit,
  reservation: Reservation,
  logger: FastifyBaseLogger,
  initiator: CancelInitiator,
  deposits: DepositService
): Promise<ResolveDepositOutcome> {
  if (initiator === "staff" || (await partyCame(reservation))) {
    // Staff cancels on the venue's behalf — waive any cancellation fee and
    // refund the deposit in full instead of evaluating guest-facing policy.
    // A guest who sat down owes no fee for coming either (#15086).
    try {
      await deposits.refund(deposit.id);
    } catch (err) {
      return {
        ok: false,
        failure: classifyDepositFailure(
          err,
          reservation,
          deposit.id,
          logger,
          "Failed to refund deposit without a fee on cancellation; aborting cancel to avoid ghost state"
        ),
      };
    }
    return { ok: true, resolved: { depositId: deposit.id, stripeOp: "refund" } };
  }

  const venuePolicy = withAcceptedTerms(
    reservation.venueId ? await venueService.getPolicyById(reservation.venueId) : null,
    await acceptedTermsForReservation(reservation)
  );

  const policy =
    venuePolicy?.freeCancellationHours != null
      ? {
          depositAmountCents: deposit.amountCents,
          freeCancellationHours: venuePolicy.freeCancellationHours,
          lateCancellationFeePercent: venuePolicy.lateCancellationFeePercent ?? null,
          noShowFeePercent: venuePolicy.noShowFeePercent ?? null,
        }
      : null;

  const feeResult = evaluateCancellationFee(policy, new Date(reservation.startTime), new Date());

  let stripeOp: DepositStripeOp;
  let attemptedCapture = false;
  try {
    // A 0%/null-fee late cancel still resolves to "refund_partial" from
    // evaluateCancellationFee, with a refund equal to the whole deposit —
    // which would needlessly capture the full deposit and refund all of it
    // right back. Release the authorization instead (mirrors no-show, #5719).
    const refundsWholeDeposit =
      feeResult.depositAction === "refund_partial" &&
      feeResult.refundAmountCents >= deposit.amountCents;
    // Mirror the 0% case for a 100% late-cancellation fee: evaluateCancellationFee
    // returns "refund_partial" with refundAmountCents === 0, so without this guard
    // a full-fee late cancel records partial_refunded ($0.00 refunded) instead of
    // forfeiting with forfeitOrigin: "cancellation" (#13173).
    const forfeitsWholeDeposit =
      feeResult.depositAction === "refund_partial" && feeResult.refundAmountCents <= 0;
    if (feeResult.depositAction === "refund_full" || refundsWholeDeposit) {
      await deposits.refund(deposit.id);
      stripeOp = "refund";
    } else if (feeResult.depositAction === "forfeit" || forfeitsWholeDeposit) {
      attemptedCapture = true;
      await deposits.forfeit(deposit.id, "cancellation");
      stripeOp = "forfeit";
    } else {
      // refund_partial: capture then partially refund (also covers a partial
      // no-show where noShowFeePercent < 100).
      attemptedCapture = true;
      await deposits.refundPartial(deposit.id, feeResult.refundAmountCents);
      stripeOp = "refund_partial";
    }
  } catch (err) {
    if (err instanceof DepositRefundLegIncompleteError) {
      logger.error(
        { err, reservationId: reservation.id, depositId: deposit.id },
        "Deposit was captured on late cancellation but the guest's refund failed; aborting cancel so a retry can complete the refund"
      );
      return { ok: false, failure: DEPOSIT_REFUND_LEG_INCOMPLETE_RESULT };
    }
    if (err instanceof DepositCaptureAmbiguousError) {
      logger.error(
        {
          err,
          reservationId: reservation.id,
          depositId: deposit.id,
          intentStatus: err.intentStatus,
        },
        "Deposit capture status could not be confirmed on cancellation; aborting cancel to avoid a ghost charge"
      );
      return { ok: false, failure: DEPOSIT_CAPTURE_UNVERIFIED_RESULT };
    }
    if (
      attemptedCapture &&
      !(err instanceof DepositConcurrentUpdateError) &&
      !(err instanceof DepositTransitionError)
    ) {
      const current = await deposits.getById(deposit.id);
      if (current?.status === "uncollectable") {
        logger.warn(
          { err, reservationId: reservation.id, depositId: deposit.id },
          "Deposit authorization expired before late-cancel capture; marked uncollectable and proceeding with cancellation"
        );
        return { ok: true, resolved: null };
      }
    }
    return {
      ok: false,
      failure: classifyDepositFailure(
        err,
        reservation,
        deposit.id,
        logger,
        "Failed to process deposit on cancellation; aborting cancel to avoid ghost state"
      ),
    };
  }

  return { ok: true, resolved: { depositId: deposit.id, stripeOp } };
}

/**
 * Resolves an already-captured (`applied`) deposit on cancellation (e.g., an immediately-captured
 * Big Table event deposit). Staff cancels waive fees and refund in full; guest cancels evaluate
 * the venue's cancellation policy. Idempotent when `postCaptureRefundCents` or Stripe ground
 * truth already reflects the refund (#12878).
 */
async function resolveAppliedDeposit(
  deposit: Deposit,
  reservation: Reservation,
  logger: FastifyBaseLogger,
  initiator: CancelInitiator,
  deposits: DepositService
): Promise<ResolveDepositOutcome> {
  if ((deposit.postCaptureRefundCents ?? 0) >= deposit.amountCents) {
    return { ok: true, resolved: null };
  }

  // This money already paid towards a meal the party sat down to: only staff give it back (#15086).
  if (initiator !== "staff" && (await partyCame(reservation))) return { ok: true, resolved: null };

  let refundAmountCents: number;
  if (initiator === "staff") {
    refundAmountCents = deposit.amountCents;
  } else {
    const venuePolicy = withAcceptedTerms(
      reservation.venueId ? await venueService.getPolicyById(reservation.venueId) : null,
      await acceptedTermsForReservation(reservation)
    );
    const policy =
      venuePolicy?.freeCancellationHours != null
        ? {
            depositAmountCents: deposit.amountCents,
            freeCancellationHours: venuePolicy.freeCancellationHours,
            lateCancellationFeePercent: venuePolicy.lateCancellationFeePercent ?? null,
            noShowFeePercent: venuePolicy.noShowFeePercent ?? null,
          }
        : null;
    const feeResult = evaluateCancellationFee(policy, new Date(reservation.startTime), new Date());
    if (feeResult.depositAction === "refund_full") {
      refundAmountCents = deposit.amountCents;
    } else if (feeResult.depositAction === "refund_partial") {
      refundAmountCents = feeResult.refundAmountCents;
    } else {
      refundAmountCents = 0;
    }
  }

  if (refundAmountCents <= 0) {
    return { ok: true, resolved: null };
  }

  try {
    const { refundedCents } = await deposits.refundCaptured(
      deposit.id,
      refundAmountCents,
      "cancelRefund"
    );
    return refundedCents > 0
      ? { ok: true, resolved: { depositId: deposit.id, stripeOp: "refund_partial" } }
      : { ok: true, resolved: null };
  } catch (err) {
    return {
      ok: false,
      failure: classifyDepositFailure(
        err,
        reservation,
        deposit.id,
        logger,
        "Failed to refund captured deposit on cancellation; aborting cancel to avoid ghost state"
      ),
    };
  }
}

/** When a deposit in each of these states was recorded as captured. */
const CAPTURED_AT_FIELD = {
  forfeited: "forfeitedAt",
  applied: "appliedAt",
  partial_refunded: "refundedAt",
} as const;

/** Finishes a late cancel whose card was captured but whose refund did not go out. */
async function replayPartialRefund(
  deposit: Deposit,
  reservation: Reservation,
  logger: FastifyBaseLogger,
  deposits: DepositService
): Promise<ResolveDepositOutcome> {
  // Retry guard: a previous attempt captured the card but failed on refund.
  // Re-deriving the action from the current clock risks crossing the
  // no-show boundary and calling forfeit() on an already-captured deposit
  // (DepositTransitionError → permanent 500). Replay refundPartial using
  // the PERSISTED amounts instead.
  if (deposit.refundAmountCents == null) {
    logger.error(
      { depositId: deposit.id, reservationId: reservation.id },
      "partial_refunded deposit missing persisted refund amount; cannot replay"
    );
    return { ok: false, failure: DEPOSIT_FAILURE_RESULT };
  }
  try {
    await deposits.refundPartial(deposit.id, deposit.refundAmountCents);
  } catch (err) {
    if (err instanceof DepositWrittenOffUncollectableError) {
      // The authorization was canceled before this row's capture ever
      // landed — nothing was ever charged. The cancellation can still
      // proceed; there is simply no Stripe op left to name (#5722 R5
      // LOW-2).
      logger.warn(
        { err, reservationId: reservation.id, depositId: deposit.id },
        "Deposit authorization was canceled before capture; marked uncollectable and proceeding with cancellation"
      );
      return { ok: true, resolved: null };
    }
    if (err instanceof DepositConcurrentUpdateError) {
      logger.warn(
        { err, reservationId: reservation.id, depositId: deposit.id },
        "The deposit's refund is already being sent; cancellation can be retried"
      );
      return { ok: false, failure: DEPOSIT_CONCURRENT_RETRY_RESULT };
    }
    logger.error(
      { err, reservationId: reservation.id, depositId: deposit.id },
      "Failed to replay partial refund on cancellation retry; aborting cancel"
    );
    // A re-entrant replay that couldn't confirm itself (#5722 R4 LOW-1) —
    // never the generic "could not process" wording, since the card was
    // almost certainly already charged.
    return {
      ok: false,
      failure:
        err instanceof DepositRefundLegIncompleteError
          ? DEPOSIT_REFUND_LEG_INCOMPLETE_RESULT
          : err instanceof DepositCaptureAmbiguousError
            ? DEPOSIT_CAPTURE_UNVERIFIED_RESULT
            : DEPOSIT_FAILURE_RESULT,
    };
  }
  return { ok: true, resolved: { depositId: deposit.id, stripeOp: "refund_partial" } };
}

/**
 * Resolves the deposit associated with `reservation` — replaying a
 * `partial_refunded` retry from its persisted amounts, re-verifying a stuck
 * `forfeited`/`applied` capture against Stripe (#5722 R4/R5 MED-1), or
 * evaluating the cancellation policy against the current clock for a fresh
 * `held` deposit.
 *
 * A deposit and its reservation must never diverge: this always runs BEFORE
 * the reservation is flipped to CANCELLED, and any money-path failure aborts
 * the cancel entirely (returns a failure result) rather than leaving a
 * `held` deposit stranded against a cancelled reservation ("ghost state").
 */
async function resolveDeposit(
  reservation: Reservation,
  logger: FastifyBaseLogger,
  initiator: CancelInitiator,
  deposits: DepositService
): Promise<ResolveDepositOutcome> {
  const deposit = await deposits.getByReservationId(reservation.id);
  if (!deposit) return { ok: true, resolved: null };

  if (deposit.status === "partial_refunded" && !(await partyCame(reservation))) {
    return replayPartialRefund(deposit, reservation, logger, deposits);
  }

  // A half-done late fee joins these once the party has sat: it is no longer owed, so replaying it
  // could charge a card that was never charged (#15086).
  if (
    deposit.status === "forfeited" ||
    deposit.status === "applied" ||
    deposit.status === "partial_refunded"
  ) {
    // Retry guard: a previous attempt's capture reconciliation couldn't
    // confirm the charge with Stripe (DepositCaptureAmbiguousError, #5722
    // M3) and left the row at this optimistic terminal status without ever
    // proving it. Falling through to `resolved: null` below (the pre-fix
    // behaviour) would cancel straight off the row's own unverified status —
    // trusting a status this invocation never itself verified is exactly the
    // ghost-charge risk (#5722 R4 MED-1). Re-verify against Stripe first.
    //
    // A CANCEL is never the SAME operation that produced a forfeited/applied
    // row — that is always a no-show forfeit or the staff manual-capture
    // route — so recapture is never safe here; `allowRecapture` is always
    // `false` (#5722 R5 MED-1).
    const timestampField = CAPTURED_AT_FIELD[deposit.status];
    const verification = await deposits.verifyCaptureCompleted(
      deposit.id,
      deposit.status,
      timestampField,
      false
    );
    if (verification === "failed") {
      logger.error(
        { reservationId: reservation.id, depositId: deposit.id, depositStatus: deposit.status },
        "Could not verify a previously-ambiguous deposit capture before cancelling; aborting to avoid a ghost charge"
      );
      return { ok: false, failure: DEPOSIT_CAPTURE_UNVERIFIED_RESULT };
    }
    if (verification === "concurrent") {
      // A concurrent transition already moved the row off `deposit.status`
      // before this rollback's own CAS write landed — an ordinary
      // in-progress conflict, not a failure (#5744 stripe-flow-reviewer
      // REGRESSION fix).
      return { ok: false, failure: DEPOSIT_CONCURRENT_RETRY_RESULT };
    }
    if (verification === "in-flight") {
      // The prior capture attempt may still be settling with Stripe — this
      // is retryable, never a permanent failure (#5744 stripe-flow-reviewer
      // follow-up).
      return { ok: false, failure: DEPOSIT_CAPTURE_IN_FLIGHT_RESULT };
    }
    if (verification === "uncollectable") {
      // No money moved — the deposit was written off, not captured. Nothing
      // for this cancel to resolve against Stripe (#5722 R5 LOW-2).
      logger.warn(
        { reservationId: reservation.id, depositId: deposit.id },
        "Deposit authorization was canceled before capture; marked uncollectable, proceeding with cancellation"
      );
      return { ok: true, resolved: null };
    }
    if (verification === "rolled-back-to-held") {
      // Nothing was ever charged, and this wasn't the operation that set the
      // status — re-fetch the now-held row and re-run normal cancellation
      // policy evaluation fresh, exactly as if it started `held` (#5722 R5
      // MED-1).
      const rolledBack = await deposits.getById(deposit.id);
      if (rolledBack?.status !== "held") {
        // A concurrent transition beat this rollback to the row — an
        // ordinary retryable conflict, not a failure.
        return { ok: false, failure: DEPOSIT_CONCURRENT_RETRY_RESULT };
      }
      return resolveHeldDeposit(rolledBack, reservation, logger, initiator, deposits);
    }
    if (verification === "recaptured") {
      // Unreachable in practice — `allowRecapture` is always `false` above
      // in a cancel context — but if it ever occurred, money DID move THIS
      // call and must be tracked for reconciliation, unlike "succeeded"
      // below.
      return { ok: true, resolved: { depositId: deposit.id, stripeOp: "forfeit" } };
    }
    // The fee was charged before the party sat, so what is left to do is send the guest the rest.
    if (deposit.status === "partial_refunded") {
      return replayPartialRefund(deposit, reservation, logger, deposits);
    }
    // "succeeded": for a captured (`applied`) deposit with refundable balance remaining (e.g., an
    // immediately-captured Big Table deposit), refund according to staff waiver or guest policy.
    // For a forfeited deposit (or one already fully refunded), nothing moved THIS call (#5722 R5 LOW-3).
    if (
      deposit.status === "applied" &&
      (deposit.postCaptureRefundCents ?? 0) < deposit.amountCents
    ) {
      return resolveAppliedDeposit(deposit, reservation, logger, initiator, deposits);
    }
    return { ok: true, resolved: null };
  }

  if (deposit.status !== "held") return { ok: true, resolved: null };

  return resolveHeldDeposit(deposit, reservation, logger, initiator, deposits);
}

/** What follows a committed cancel. Best effort: it never fails the cancellation. */
async function afterCancelled(
  reservation: Reservation,
  updated: Reservation,
  deps: CancelReservationDeps
): Promise<void> {
  // A cancelled reservation's party invite must stop working (The Invitation, #8661).
  // Best effort: the cancel (and any money moved) already succeeded, so never fail it here.
  if (reservation.venueId) {
    try {
      await revokeInvitesForReservation({
        venueId: reservation.venueId,
        reservationId: reservation.id,
      });
    } catch (err) {
      deps.logger.warn({ err, reservationId: reservation.id }, "Could not revoke party invites");
    }

    // Automated cancellation backfill (#12877): notify the earliest matching
    // date-specific SlotAlert subscriber with a 15-minute pre-held claim link.
    // Best effort: never fail a committed cancellation if backfill throws.
    if (deps.onCancelledBackfill) {
      try {
        await deps.onCancelledBackfill(updated);
      } catch (err) {
        deps.logger.warn(
          { err, reservationId: reservation.id, venueId: reservation.venueId },
          "Could not run slot-alert cancellation backfill"
        );
      }
    }
  }
}

/**
 * Domain-level cancel: validates the status transition BEFORE any money
 * moves (a stale-status cancel — e.g. staff re-cancelling an already
 * CANCELLED reservation — must never touch the deposit), then owns deposit
 * resolution ordering, the `partial_refunded` retry guard and
 * abort-on-money-failure. What the winning cancel sets off afterwards
 * (reminder teardown, the guest's cancellation email, the live event) is
 * applied by the reservation-transitions `cancel` verb, on success only.
 */
export async function cancelReservationWithDeposit(
  reservation: Reservation,
  // Kept for call-site stability; the guest's manage link is now carried to the
  // cancellation email by the transitions `cancel` verb, not used here.
  _manageToken: string,
  deps: CancelReservationDeps,
  options: CancelReservationOptions = {}
): Promise<CancelReservationResult> {
  const { initiator = "guest", cancellationReason, cancellationNote, actor } = options;

  try {
    transitionReservation(reservation.status, "CANCELLED");
  } catch (err) {
    if (err instanceof ReservationTransitionError) {
      return {
        success: false,
        status: 409,
        code: "booking-changed",
        title: "Conflict",
        detail: err.message,
      };
    }
    throw err;
  }

  const eventTable = await cancelEventTable(reservation, {
    reason: cancellationReason,
    note: cancellationNote,
    actor: actor ?? SYSTEM_ACTOR,
  });
  if (eventTable.kind === "lost") {
    return {
      success: false,
      status: 409,
      code: "booking-changed",
      title: "Conflict",
      detail: "Reservation was already cancelled by a concurrent request",
    };
  }
  if (eventTable.kind === "released") {
    await afterCancelled(reservation, eventTable.reservation, deps);
    return { success: true, reservation: eventTable.reservation, eventContinues: true };
  }

  const depositOutcome = await resolveDeposit(reservation, deps.logger, initiator, deps.deposits);
  if (!depositOutcome.ok) return depositOutcome.failure;
  const { resolved } = depositOutcome;

  let updated: Reservation | null;
  try {
    updated = await reservationService.update(
      reservation.id,
      {
        status: "CANCELLED",
        ...(cancellationReason !== undefined && { cancellationReason }),
        ...(cancellationNote !== undefined && { cancellationNote }),
      },
      actor
    );
  } catch (err) {
    // The status write re-validates the transition against a freshly fetched
    // row (reservation.ts). A concurrent status change during the round trip
    // makes CANCELLED an invalid transition, so update() rethrows
    // ReservationTransitionError.
    if (resolved === null) {
      // No money moved this call (no deposit, or one already resolved by the
      // winning request). This is the ordinary concurrent-cancel loser, not a
      // ghost state: preserve the harmless 409 for an invalid transition and
      // rethrow anything else (a genuine infra failure, exactly as before).
      if (err instanceof ReservationTransitionError) {
        return {
          success: false,
          status: 409,
          code: "booking-changed",
          title: "Conflict",
          detail: err.message,
        };
      }
      throw err;
    }
    const current = await reservationService.getById(reservation.id);
    if (current?.status === "CANCELLED") {
      return {
        success: false,
        status: 409,
        code: "booking-changed",
        title: "Conflict",
        detail: "Reservation was already cancelled by a concurrent request",
      };
    }
    // The deposit has ALREADY been resolved against Stripe (money moved) but
    // the status did not change: a ghost state. Log it explicitly (naming the
    // resolved deposit + Stripe op) so ops/finance can reconcile, and return a
    // distinct result — never a bare 409 that reads as a harmless conflict.
    deps.logger.error(
      {
        err,
        reservationId: reservation.id,
        depositId: resolved.depositId,
        stripeOp: resolved.stripeOp,
      },
      "Reservation status update failed AFTER the deposit was already resolved against Stripe; deposit and reservation status now diverge and require manual reconciliation"
    );
    return DEPOSIT_RESOLVED_STATUS_WRITE_FAILED_RESULT;
  }
  if (!updated) {
    if (resolved !== null) {
      const current = await reservationService.getById(reservation.id);
      if (current?.status === "CANCELLED") {
        return {
          success: false,
          status: 409,
          code: "booking-changed",
          title: "Conflict",
          detail: "Reservation was already cancelled by a concurrent request",
        };
      }
      deps.logger.error(
        {
          reservationId: reservation.id,
          depositId: resolved.depositId,
          stripeOp: resolved.stripeOp,
        },
        "Reservation status update returned null AFTER the deposit was already resolved against Stripe; deposit and reservation status now diverge and require manual reconciliation"
      );
      return DEPOSIT_RESOLVED_STATUS_WRITE_FAILED_RESULT;
    }
    // The status CAS inside reservationService.update matched no row: a
    // concurrent cancel already transitioned this reservation off its observed
    // status (or the row is gone). We lost the race — the reservation is
    // already CANCELLED — so we short-circuit WITHOUT re-notifying. The winning
    // request owns the single guest notification and reminder-job cancellation.
    return {
      success: false,
      status: 409,
      code: "booking-changed",
      title: "Conflict",
      detail: "Reservation was already cancelled by a concurrent request",
    };
  }

  await afterCancelled(reservation, updated, deps);

  return { success: true, reservation: updated };
}
