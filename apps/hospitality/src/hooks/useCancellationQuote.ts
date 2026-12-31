/**
 * Single owner of the staff "cancel with fee" quote.
 *
 * "What we told the guest" (the displayed fee + label) and "what we did" (the
 * executed cancellation) previously lived in different modules and were never
 * reconciled: the dialog re-derived the fee at render and formatted its own
 * label, while the cancel mutation knew nothing about it. This module makes the
 * interface explicit — one quote (policy + timing → fee + label) that both the
 * dialog and the cancel mutation consume, so a single evaluation drives both.
 */
import { useAuth } from "@mbe/auth/react";
import {
  evaluateCancellationFee,
  feeAfterRefunds,
  quoteDeposit,
  unsentRefundFee,
  keptDepositFee,
} from "@mbe/cancellation-policy";
import type {
  CancellationPolicy,
  CancellationFeeResult,
  UnsentRefundDeposit,
  KeptDeposit,
} from "@mbe/cancellation-policy";
import { defaultT } from "../i18n/default-t.js";
import { localeRuntime } from "../i18n/runtime.js";
import { formatCurrencyFromCents } from "../utils/format.js";
import { useIsAdmin } from "./useIsAdmin.js";
import { useVenuePolicy } from "./useVenuePolicy.js";

export interface CancellationQuote {
  /** Fee evaluation — "what we did": amounts, refund, and deposit action. */
  fee: CancellationFeeResult;
  /** Plain-language label — "what we told the guest". */
  label: string;
  /** ISO currency code used to format the label (e.g. "usd"). */
  currency: string;
}

/** The persisted audit note is a record, not UI copy, so it is always written in en-US. */
const AUDIT_LOCALE = "en-US";

/**
 * Builds the plain-language fee label in `locale`. The dialog shows it in the dashboard
 * locale (this module is pure, so it reads the runtime's language rather than a hook); the
 * saved audit note uses en-US so the record reads the same whoever cancelled.
 */
function buildFeeLabel(
  fee: CancellationFeeResult,
  currency: string,
  locale: string = localeRuntime.i18n.language,
  isPartlyRefunded = false
): string {
  const t =
    locale === localeRuntime.i18n.language ? defaultT : localeRuntime.i18n.getFixedT(locale);
  const feeAmount = formatCurrencyFromCents(fee.feeAmountCents, currency, locale);
  const refund = formatCurrencyFromCents(fee.refundAmountCents, currency, locale);
  switch (fee.feeType) {
    case "none":
      return t(
        isPartlyRefunded ? "timeline.cancel.fee.noneRemaining" : "timeline.cancel.fee.none",
        { refund }
      );
    case "late":
      return t("timeline.cancel.fee.late", { fee: feeAmount, refund });
    case "noshow":
      return t("timeline.cancel.fee.noshow", { fee: feeAmount, refund });
  }
}

/** Who is cancelling — mirrors the server's `initiator` (reservations.ts). */
export type CancellationInitiator = "staff" | "guest";

/**
 * Pure evaluation of the cancellation quote. Returns `null` when the venue has
 * no cancellation policy — callers hide the fee section entirely in that case.
 *
 * A `staff` initiator mirrors the server's staff branch
 * (`reservation-cancellation.ts`): the fee is waived and the deposit refunded in
 * full, so no fee is quoted or recorded. `guest` (default) applies the policy.
 *
 * `now` is injectable for deterministic testing; production callers omit it.
 *
 * `alreadyRefundedCents` is what an applied deposit gave back before. The server counts it towards
 * the refund, so the fee is at most what is left, and the refund is the rest (#15371).
 */
export function evaluateCancellationQuote(
  policy: CancellationPolicy | null,
  reservationTime: Date,
  currency = "usd",
  now: Date = new Date(),
  initiator: CancellationInitiator = "guest",
  alreadyRefundedCents = 0
): CancellationQuote | null {
  if (!policy) return null;
  const evaluated: CancellationFeeResult =
    initiator === "staff"
      ? {
          feeType: "none",
          feeAmountCents: 0,
          refundAmountCents: policy.depositAmountCents,
          depositAction: "refund_full",
        }
      : evaluateCancellationFee(policy, reservationTime, now);
  const fee = feeAfterRefunds(evaluated, policy.depositAmountCents, alreadyRefundedCents);
  const label = buildFeeLabel(fee, currency, undefined, alreadyRefundedCents > 0);
  return { fee, label, currency };
}

/** The quote for a late fee already decided: its refund is still being retried (#15387). */
export function unsentRefundQuote(
  deposit: UnsentRefundDeposit | null | undefined,
  currency = "usd"
): CancellationQuote | null {
  const fee = deposit ? unsentRefundFee(deposit) : null;
  return fee && { fee, label: buildFeeLabel(fee, currency), currency };
}

/** The quote for a deposit already kept: cancelling returns nothing of it (#15399). */
export function keptDepositQuote(
  deposit: KeptDeposit | null | undefined,
  currency = "usd"
): CancellationQuote | null {
  const fee = deposit ? keptDepositFee(deposit) : null;
  if (!fee) return null;
  const kept = formatCurrencyFromCents(fee.feeAmountCents, currency, localeRuntime.i18n.language);
  return { fee, label: defaultT("timeline.cancel.fee.kept", { kept }), currency };
}

/**
 * Folds the quoted fee into the persisted cancellation note so the executed
 * cancellation records what the guest was quoted. The reservations service is
 * authoritative for the actual refund, but the note is the only persisted
 * surface that ties "what we told the guest" to "what we did". No-op for free
 * cancellations, where there is no fee to reconcile. Written in en-US regardless of the
 * dashboard locale (see `AUDIT_LOCALE`).
 */
export function withQuotedFeeNote(note: string, quote: CancellationQuote | null): string {
  if (!quote || quote.fee.feeType === "none") return note;
  const audit = `Quoted at cancellation: ${buildFeeLabel(quote.fee, quote.currency, AUDIT_LOCALE)}`;
  return note ? `${note}\n${audit}` : audit;
}

export interface UseCancellationQuoteParams {
  /** Venue slug used to fetch the cancellation policy. */
  slug: string | undefined;
  /** The reservation start time. When absent, no quote is produced. */
  reservationTime: Date | undefined;
  /** Party size used to multiply per-person deposit amounts when no actual deposit is supplied. */
  partySize?: number;
  /** Actual stored deposit amount in cents when known (overrides venue config calculation). */
  depositAmountCents?: number | null;
  /** What that deposit already gave back, in cents. */
  alreadyRefundedCents?: number;
  /** ISO currency code (e.g. "usd"). Defaults to "usd". */
  currency?: string;
  /** The booking's own email: staff cancelling a booking of theirs are charged as its guest. */
  guestEmail?: string | null;
}

/**
 * Resolves the cancellation quote for a reservation by reusing the re-pointed
 * `useVenuePolicy` (which reads `api.venues.getPublicConfig`) — the policy is
 * fetched once and the quote is derived locally; the raw config is never
 * re-fetched here.
 */
export function useCancellationQuote({
  slug,
  reservationTime,
  partySize,
  depositAmountCents,
  alreadyRefundedCents = 0,
  currency = "usd",
  guestEmail,
}: UseCancellationQuoteParams): {
  quote: CancellationQuote | null;
  isLoading: boolean;
  /** The policy could not be read, or not yet. */
  isUnknown: boolean;
} {
  const { policy, depositType, isLoading, isUnknown } = useVenuePolicy(slug);
  // As the server decides it (`venue-scope.ts`): the fee is waived for admins and venue members,
  // except a member whose verified email is the booking's.
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const isOwnBooking =
    !isAdmin && user?.emailVerified === true && !!guestEmail && user.email === guestEmail;
  const effectivePolicy =
    policy === null
      ? null
      : depositAmountCents != null
        ? { ...policy, depositAmountCents }
        : depositType === "per_person" && (partySize == null || partySize <= 0)
          ? null
          : {
              ...policy,
              depositAmountCents: quoteDeposit(
                { depositType: depositType ?? null, amountCents: policy.depositAmountCents },
                partySize ?? 0
              ),
            };
  const quote = reservationTime
    ? evaluateCancellationQuote(
        effectivePolicy,
        reservationTime,
        currency,
        undefined,
        isOwnBooking ? "guest" : "staff",
        alreadyRefundedCents
      )
    : null;
  return { quote, isLoading, isUnknown };
}
