import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
// "/pure" does not inject js.stripe.com on import; only loadStripe() does, at the payment step.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe, StripeElementsOptions } from "@stripe/stripe-js";
import { ApiClientError } from "@mbe/api-client";
import type { createApiClient } from "@mbe/api-client";
import { Button, Alert, Text } from "@mattbutlerengineering/rialto";
import type { EffectiveDepositPolicy } from "./effectiveDepositPolicy";
import type { DepositIntentType } from "@mbe/types";
import { quoteDeposit } from "@mbe/cancellation-policy";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useDepositCancellationTerms } from "./formatDepositCancellationTerms.js";
import { describeGuestApiError } from "../../lib/describe-api-error.js";
import { toStripeLocale } from "../../lib/stripe-locale.js";
import { buildStripeAppearance } from "../../lib/stripe-card-style.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./PaymentStep.module.css";

export type BookingWidgetApiClient = ReturnType<typeof createApiClient>;

/**
 * What the card will be charged for. A venue with no cancellation policy never charges for a late
 * cancel or a no-show (#14685); a table upgrade fee is charged when the guest dines (#14805).
 */
function cardNoticeKey(savesCard: boolean, hasCancellationFees: boolean, hasUpgradeFee: boolean) {
  if (savesCard) {
    if (hasUpgradeFee) {
      return hasCancellationFees
        ? "bookingWidget.payment.saveCardNoticeUpgrade"
        : "bookingWidget.payment.saveCardNoticeUpgradeNoFees";
    }
    return hasCancellationFees
      ? "bookingWidget.payment.saveCardNotice"
      : "bookingWidget.payment.saveCardNoticeNoFees";
  }
  if (hasUpgradeFee) {
    return hasCancellationFees
      ? "bookingWidget.payment.authorizeNoticeUpgrade"
      : "bookingWidget.payment.authorizeNoticeUpgradeNoFees";
  }
  return hasCancellationFees
    ? "bookingWidget.payment.authorizeNotice"
    : "bookingWidget.payment.authorizeNoticeNoFees";
}

export interface PaymentStepProps {
  api: BookingWidgetApiClient;
  depositConfig: EffectiveDepositPolicy;
  partySize: number;
  /** The held booking the deposit is for: payment comes before confirmation (ADR-040). */
  holdId: string;
  /** What the guest typed, so the server can judge whether a deposit is owed of them. */
  guest: { name: string; email: string; phone: string };
  venueSlug: string;
  /** From an agent's checkout link: tells the server which guest this deposit is for (#13902). */
  guestToken?: string;
  stripePublishableKey: string;
  /** Called once the card or payment method is confirmed; the booking is confirmed afterwards. */
  onSuccess: (intentId: string) => void;
  /** Starting payment extends the hold once; called with its new expiry. */
  onHoldExtended: (expiresAt: string) => void;
  /** Reused clientSecret hoisted by holdId so Back -> Forward never re-creates the intent. */
  existingClientSecret?: string | null;
  /** Reused intentType hoisted alongside existingClientSecret (`payment` vs `setup`). */
  existingIntentType?: DepositIntentType | null;
  /** Called once an intent is created for this hold so its secret and type survive unmount. */
  onIntentCreated?: (
    holdId: string,
    clientSecret: string,
    intentType: DepositIntentType,
    amountCents: number
  ) => void;
  /** Returns to guest details so the guest can review/edit details without losing the hold. */
  onBack?: () => void;
  /** Cancels checkout, releasing the hold and returning to the start of the booking flow. */
  onCancel?: () => void;
  /** Confirming the booking after payment is under way. */
  finalizing?: boolean;
  /** Why confirming after payment failed, shown beside the payment form. */
  finalizeError?: string | null;
  /**
   * The hold already has a deposit, perhaps authorised before a reload (#15455). Resolves with the
   * error when the booking was refused for another reason than the deposit (#15460).
   */
  onDepositExists?: () => Promise<unknown>;
}

interface PaymentFormProps {
  intentType: DepositIntentType;
  displayAmount: string;
  onAuthorized: () => void;
  onSuccess: (intentId: string) => void;
  onError: (failure: PaymentFailure | null) => void;
  onProcessingChange: (processing: boolean) => void;
  onCancel?: () => void;
  finalizing: boolean;
  cardAuthorized: boolean;
}

function PaymentForm({
  intentType,
  displayAmount,
  onAuthorized,
  onSuccess,
  onError,
  onProcessingChange,
  onCancel,
  finalizing,
  cardAuthorized,
}: PaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const submittingRef = useRef(false);
  const authorizedIntentIdRef = useRef<string | null>(null);
  const { t } = useTranslation();

  const handleSubmit = useCallback(async () => {
    if (submittingRef.current) return;
    if (authorizedIntentIdRef.current) {
      onError(null);
      onSuccess(authorizedIntentIdRef.current);
      return;
    }
    if (!stripe || !elements) return;

    submittingRef.current = true;
    setIsProcessing(true);
    onProcessingChange(true);
    onError(null);

    try {
      if (intentType === "setup") {
        const result = await stripe.confirmSetup({
          elements,
          redirect: "if_required",
        });

        if (result.error) {
          onError({ source: "stripe", message: result.error.message });
        } else if (result.setupIntent) {
          authorizedIntentIdRef.current = result.setupIntent.id;
          onAuthorized();
          onSuccess(result.setupIntent.id);
        }
      } else {
        const result = await stripe.confirmPayment({
          elements,
          redirect: "if_required",
        });

        if (result.error) {
          onError({ source: "stripe", message: result.error.message });
        } else if (result.paymentIntent) {
          authorizedIntentIdRef.current = result.paymentIntent.id;
          onAuthorized();
          onSuccess(result.paymentIntent.id);
        }
      }
    } catch (err) {
      onError({ source: "confirm", error: err });
    } finally {
      submittingRef.current = false;
      setIsProcessing(false);
      onProcessingChange(false);
    }
  }, [stripe, elements, intentType, onAuthorized, onError, onProcessingChange, onSuccess]);

  const busy = isProcessing || finalizing;
  const cancelLocked = busy || cardAuthorized;

  return (
    <>
      <div className={styles.cardElementWrapper}>
        <Text variant="label" as="label" id="card-details-label">
          {t("bookingWidget.payment.cardDetails")}
        </Text>
        <div
          className={styles.cardElement}
          aria-labelledby="card-details-label"
          data-testid="card-details-element"
        >
          <PaymentElement />
        </div>
      </div>

      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={() => void handleSubmit()}
          disabled={!stripe || !elements || busy}
          isLoading={busy}
          loadingText={t("bookingWidget.payment.processing")}
        >
          {cardAuthorized
            ? t("bookingWidget.details.complete")
            : intentType === "setup"
              ? t("bookingWidget.payment.saveCard")
              : t("bookingWidget.payment.authorize", { amount: displayAmount })}
        </Button>
        {onCancel && (
          <ConfirmButton
            variant="secondary"
            type="button"
            ask={{
              title: t("bookingWidget.payment.cancelAsk.title"),
              description: t("bookingWidget.payment.cancelAsk.description"),
              confirmLabel: t("bookingWidget.payment.cancelAsk.confirm"),
              keepLabel: t("bookingWidget.payment.cancelAsk.keep"),
            }}
            onConfirm={onCancel}
            disabled={cancelLocked}
          >
            {t("bookingWidget.payment.cancel")}
          </ConfirmButton>
        )}
      </div>
    </>
  );
}

/** What went wrong, kept unworded so that it follows a change of language. */
type PaymentFailure =
  | { source: "deposit" | "confirm"; error: unknown }
  | { source: "stripe"; message: string | undefined };

function describeFailure(failure: PaymentFailure, t: TFunction, stripeSpeaksIt: boolean): string {
  if (failure.source === "stripe") {
    return (stripeSpeaksIt && failure.message) || t("bookingWidget.payment.failed");
  }
  if (failure.source === "deposit") return depositRefusal(failure.error, t);
  return describeGuestApiError(failure.error, t).detail;
}

/** Why the server would not take a deposit. The shared sentences talk about times and forms. */
function depositRefusal(error: unknown, t: TFunction): string {
  const { category, detail } = describeGuestApiError(error, t);
  if (category === "conflict") return t("bookingWidget.payment.depositExists");
  if (category === "validationError") return t("bookingWidget.payment.depositNotNeeded");
  if (category === "notFound") return t("bookingWidget.errors.holdExpired");
  return detail;
}

interface ResolvedIntent {
  clientSecret: string;
  intentType: DepositIntentType;
}

export function PaymentStep({
  api,
  depositConfig,
  partySize,
  holdId,
  guest,
  venueSlug,
  guestToken,
  stripePublishableKey,
  onSuccess,
  onHoldExtended,
  existingClientSecret = null,
  existingIntentType = null,
  onIntentCreated,
  onBack,
  onCancel,
  finalizing = false,
  finalizeError = null,
  onDepositExists,
}: PaymentStepProps) {
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const [fetchState, setFetchState] = useState<{
    key: string;
    intent?: ResolvedIntent;
    failure?: PaymentFailure;
  } | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [cardAuthorized, setCardAuthorized] = useState(false);
  const [submitFailure, setSubmitFailure] = useState<PaymentFailure | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const { t, i18n } = useTranslation();
  const stripeLocale = toStripeLocale(i18n.language);
  // Stripe words card refusals in the locale it is loaded with. Loading it again would empty the
  // card form, so after a language change only the form follows, through `elementsOptions`.
  const [loadedLocale] = useState(stripeLocale);
  const [stripePromise] = useState<Promise<Stripe | null>>(() =>
    loadStripe(stripePublishableKey, { locale: loadedLocale })
  );
  const amountCents = quoteDeposit(depositConfig, partySize);
  const currency = depositConfig.currency ?? "usd";
  const { formatMoney } = useVenueFormat({ ianaTimezone: "", currencyCode: currency });
  const displayAmount = formatMoney(amountCents);
  const cancellationTerms = useDepositCancellationTerms(depositConfig, partySize);
  const upgradeFeeCents = depositConfig.upgradeFeeCents ?? 0;

  const sessionId = existingClientSecret ? null : api.holds.getSessionId();
  const sessionMissing = !existingClientSecret && !sessionId;
  const requestKey = `${venueSlug}:${holdId}:${retryToken}`;

  // Refs avoid re-triggering depositIntent when parent callbacks or guest object identity change.
  const onIntentCreatedRef = useRef(onIntentCreated);
  const onHoldExtendedRef = useRef(onHoldExtended);
  const guestRef = useRef(guest);
  const onDepositExistsRef = useRef(onDepositExists);
  useEffect(() => {
    onDepositExistsRef.current = onDepositExists;
    onIntentCreatedRef.current = onIntentCreated;
    onHoldExtendedRef.current = onHoldExtended;
    guestRef.current = guest;
  });

  // Deduplicates StrictMode double-mount so depositIntent is requested once per hold/retry.
  const inFlightRef = useRef<{
    key: string;
    promise: ReturnType<BookingWidgetApiClient["publicVenue"]["depositIntent"]>;
  } | null>(null);

  useEffect(() => {
    if (existingClientSecret || !sessionId) return;

    let cancelled = false;
    let promise: ReturnType<BookingWidgetApiClient["publicVenue"]["depositIntent"]>;
    if (inFlightRef.current?.key === requestKey) {
      promise = inFlightRef.current.promise;
    } else {
      const currentGuest = guestRef.current;
      promise = api.publicVenue.depositIntent(
        venueSlug,
        {
          holdId,
          guestEmail: currentGuest.email || undefined,
          guestName: currentGuest.name || undefined,
          guestPhone: currentGuest.phone || undefined,
          ...(upgradeFeeCents ? { shownUpgradeFeeCents: upgradeFeeCents } : {}),
        },
        sessionId,
        ...(guestToken === undefined ? [] : [guestToken])
      );
      inFlightRef.current = { key: requestKey, promise };
    }

    void promise
      .then((res) => {
        if (cancelled) return;
        const intentType: DepositIntentType = res.intentType ?? "payment";
        setFetchState({ key: requestKey, intent: { clientSecret: res.clientSecret, intentType } });
        onIntentCreatedRef.current?.(holdId, res.clientSecret, intentType, res.amountCents);
        if (res.holdExpiresAt) onHoldExtendedRef.current(res.holdExpiresAt);
      })
      .catch((err: unknown) => {
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        if (cancelled) return;
        setFetchState({ key: requestKey, failure: { source: "deposit", error: err } });
        if (!(err instanceof ApiClientError) || err.statusCode !== 409) return;
        void onDepositExistsRef.current?.().then((refusal) => {
          if (cancelled || !refusal) return;
          setFetchState({ key: requestKey, failure: { source: "confirm", error: refusal } });
        });
      });

    return () => {
      cancelled = true;
    };
  }, [
    api,
    venueSlug,
    holdId,
    existingClientSecret,
    sessionId,
    guestToken,
    requestKey,
    upgradeFeeCents,
  ]);

  const intent: ResolvedIntent | null = useMemo(() => {
    if (existingClientSecret) {
      return { clientSecret: existingClientSecret, intentType: existingIntentType ?? "payment" };
    }
    return fetchState?.key === requestKey ? (fetchState.intent ?? null) : null;
  }, [existingClientSecret, existingIntentType, fetchState, requestKey]);

  const describe = (failure: PaymentFailure | null | undefined) =>
    failure
      ? describeFailure(failure, t, stripeLocale.slice(0, 2) === loadedLocale.slice(0, 2))
      : null;
  const initError = existingClientSecret
    ? null
    : sessionMissing
      ? t("bookingWidget.payment.sessionExpired")
      : fetchState?.key === requestKey
        ? describe(fetchState.failure)
        : null;
  const error = describe(submitFailure) ?? initError;
  const loadingIntent = !existingClientSecret && !sessionMissing && !intent && !initError;

  const appearance = useMemo(() => buildStripeAppearance(containerEl), [containerEl]);
  const elementsOptions: StripeElementsOptions | undefined = useMemo(
    () =>
      intent ? { clientSecret: intent.clientSecret, appearance, locale: stripeLocale } : undefined,
    [intent, appearance, stripeLocale]
  );

  const busy = isProcessing || finalizing;
  // Once the payment method has been confirmed (including when final confirmation failed),
  // disable Back so the guest cannot lose track of an already-authorized hold.
  const backDisabled = busy || cardAuthorized || Boolean(finalizeError);
  const handleAuthorized = useCallback(() => setCardAuthorized(true), []);

  return (
    <div ref={setContainerEl} className={styles.container}>
      {onBack && (
        <div className={styles.topBar}>
          <Button variant="ghost" size="sm" type="button" onClick={onBack} disabled={backDisabled}>
            {t("bookingWidget.back")}
          </Button>
        </div>
      )}

      <div className={styles.depositSummary}>
        <Text variant="label" as="h3">
          {t("bookingWidget.payment.depositRequired")}
        </Text>
        <div className={styles.amountRow}>
          <Text variant="display" as="p">
            {displayAmount}
          </Text>
          {depositConfig.depositType === "per_person" && (
            <Text variant="caption" color="secondary">
              {t("bookingWidget.payment.perPerson", {
                count: partySize,
                amount: formatMoney(depositConfig.amountCents ?? 0),
              })}
            </Text>
          )}
        </div>
        <Text variant="caption" color="secondary">
          {t(
            cardNoticeKey(
              intent?.intentType === "setup",
              Boolean(cancellationTerms),
              upgradeFeeCents > 0
            ),
            { amount: displayAmount, fee: formatMoney(upgradeFeeCents) }
          )}
        </Text>
      </div>

      {cancellationTerms && (
        <div className={styles.policyCard}>
          <Text variant="label" as="h4">
            {t("bookingWidget.payment.cancellationPolicy")}
          </Text>
          <Text variant="caption">{cancellationTerms}</Text>
        </div>
      )}

      {(error ?? finalizeError) && (
        <Alert variant="error" title={t("bookingWidget.payment.errorTitle")}>
          {error ?? finalizeError}
        </Alert>
      )}

      {intent && elementsOptions ? (
        <Elements key={intent.clientSecret} stripe={stripePromise} options={elementsOptions}>
          <PaymentForm
            intentType={intent.intentType}
            displayAmount={displayAmount}
            onAuthorized={handleAuthorized}
            onSuccess={onSuccess}
            onError={setSubmitFailure}
            onProcessingChange={setIsProcessing}
            onCancel={onCancel}
            finalizing={finalizing}
            cardAuthorized={cardAuthorized || Boolean(finalizeError)}
          />
        </Elements>
      ) : (
        <>
          {loadingIntent && (
            <Text variant="caption" color="secondary" role="status">
              {t("bookingWidget.payment.loadingForm")}
            </Text>
          )}
          <div className={styles.actions}>
            <Button
              variant="primary"
              onClick={() => setRetryToken((count) => count + 1)}
              disabled={loadingIntent || sessionMissing || busy}
              isLoading={loadingIntent}
              loadingText={t("bookingWidget.payment.processing")}
            >
              {t("bookingWidget.payment.authorize", { amount: displayAmount })}
            </Button>
            {onCancel && (
              <ConfirmButton
                variant="secondary"
                type="button"
                ask={{
                  title: t("bookingWidget.payment.cancelAsk.title"),
                  description: t("bookingWidget.payment.cancelAsk.description"),
                  confirmLabel: t("bookingWidget.payment.cancelAsk.confirm"),
                  keepLabel: t("bookingWidget.payment.cancelAsk.keep"),
                }}
                onConfirm={onCancel}
                disabled={busy || cardAuthorized || Boolean(finalizeError)}
              >
                {t("bookingWidget.payment.cancel")}
              </ConfirmButton>
            )}
          </div>
        </>
      )}
    </div>
  );
}
