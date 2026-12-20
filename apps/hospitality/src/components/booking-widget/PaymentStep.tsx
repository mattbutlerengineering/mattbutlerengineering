import { useState, useCallback, useMemo, useRef } from "react";
import { Elements, CardElement, useStripe, useElements } from "@stripe/react-stripe-js";
// "/pure" does not inject js.stripe.com on import; only loadStripe() does, at the payment step.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe } from "@stripe/stripe-js";
import type { createApiClient } from "@mbe/api-client";
import { Button, Alert, Text } from "@mattbutlerengineering/rialto";
import type { DepositConfig } from "@mbe/types";
import { quoteDeposit } from "@mbe/cancellation-policy";
import { useTranslation } from "react-i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useDepositCancellationTerms } from "./formatDepositCancellationTerms.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { buildStripeCardElementOptions } from "../../lib/stripe-card-style.js";
import styles from "./PaymentStep.module.css";

export type BookingWidgetApiClient = ReturnType<typeof createApiClient>;

export interface PaymentStepProps {
  api: BookingWidgetApiClient;
  depositConfig: DepositConfig;
  partySize: number;
  /** The held booking the deposit is for: payment comes before confirmation (ADR-040). */
  holdId: string;
  /** What the guest typed, so the server can judge whether a deposit is owed of them. */
  guest: { name: string; email: string; phone: string };
  venueSlug: string;
  stripePublishableKey: string;
  /** Called once the card is authorised; the booking is confirmed afterwards. */
  onSuccess: (paymentIntentId: string) => void;
  /** Starting payment extends the hold once; called with its new expiry. */
  onHoldExtended: (expiresAt: string) => void;
  /** Reused PaymentIntent clientSecret hoisted by holdId so Back -> Forward never re-creates the intent. */
  existingClientSecret?: string | null;
  /** Called once a PaymentIntent is created for this hold so its clientSecret survives unmount. */
  onIntentCreated?: (holdId: string, clientSecret: string) => void;
  /** Returns to guest details so the guest can review/edit details without losing the hold. */
  onBack?: () => void;
  /** Cancels checkout, releasing the hold and returning to the start of the booking flow. */
  onCancel?: () => void;
  /** Confirming the booking after payment is under way. */
  finalizing?: boolean;
  /** Why confirming after payment failed, shown beside the card. */
  finalizeError?: string | null;
}

interface CardFormProps {
  api: BookingWidgetApiClient;
  depositConfig: DepositConfig;
  partySize: number;
  holdId: string;
  guest: PaymentStepProps["guest"];
  venueSlug: string;
  onSuccess: (paymentIntentId: string) => void;
  onHoldExtended: (expiresAt: string) => void;
  existingClientSecret: string | null;
  onIntentCreated?: (holdId: string, clientSecret: string) => void;
  onBack?: () => void;
  onCancel?: () => void;
  finalizing: boolean;
  finalizeError: string | null;
}

function CardForm({
  api,
  depositConfig,
  partySize,
  holdId,
  guest,
  venueSlug,
  onSuccess,
  onHoldExtended,
  existingClientSecret,
  onIntentCreated,
  onBack,
  onCancel,
  finalizing,
  finalizeError,
}: CardFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const [cardAuthorized, setCardAuthorized] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cardContainer, setCardContainer] = useState<HTMLDivElement | null>(null);
  // The deposit exists once its intent is made, and the server allows one per hold: a declined
  // card (or Back -> Forward retry) reuses the same intent instead of asking for a second one.
  const clientSecretRef = useRef<string | null>(existingClientSecret);

  const { t } = useTranslation();
  const amountCents = quoteDeposit(depositConfig, partySize);
  const currency = depositConfig.currency ?? "usd";
  const { formatMoney } = useVenueFormat({ ianaTimezone: "", currencyCode: currency });
  const displayAmount = formatMoney(amountCents);
  const cancellationTerms = useDepositCancellationTerms(depositConfig, partySize);

  const handleSubmit = useCallback(async () => {
    if (!stripe || !elements) return;

    const cardElement = elements.getElement(CardElement);
    if (!cardElement) return;

    setIsProcessing(true);
    setError(null);

    try {
      // The booking session that made the hold is the server's proof of ownership (#6304).
      const sessionId = api.holds.getSessionId();
      if (!sessionId) {
        setError(t("bookingWidget.payment.sessionExpired"));
        return;
      }

      let clientSecret = existingClientSecret ?? clientSecretRef.current;
      if (clientSecret === null) {
        const paymentIntent = await api.publicVenue.depositIntent(
          venueSlug,
          {
            holdId,
            guestEmail: guest.email || undefined,
            guestName: guest.name || undefined,
            guestPhone: guest.phone || undefined,
          },
          sessionId
        );
        clientSecret = paymentIntent.clientSecret;
        clientSecretRef.current = clientSecret;
        onIntentCreated?.(holdId, clientSecret);
        if (paymentIntent.holdExpiresAt) onHoldExtended(paymentIntent.holdExpiresAt);
      }

      const result = await stripe.confirmCardPayment(clientSecret, {
        payment_method: { card: cardElement },
      });

      if (result.error) {
        setError(result.error.message ?? t("bookingWidget.payment.failed"));
      } else if (result.paymentIntent) {
        setCardAuthorized(true);
        onSuccess(result.paymentIntent.id);
      }
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      setIsProcessing(false);
    }
  }, [
    stripe,
    elements,
    api,
    venueSlug,
    holdId,
    guest,
    existingClientSecret,
    onIntentCreated,
    onSuccess,
    onHoldExtended,
    t,
  ]);

  const busy = isProcessing || finalizing;
  // Once the card has been authorized (including when final confirmation failed),
  // disable Back so the guest cannot lose track of an already-authorized hold.
  const backDisabled = busy || cardAuthorized || Boolean(finalizeError);
  const cardElementOptions = useMemo(
    () => buildStripeCardElementOptions(cardContainer),
    [cardContainer]
  );

  return (
    <div className={styles.container}>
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
          {t("bookingWidget.payment.authorizeNotice", { amount: displayAmount })}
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

      <div className={styles.cardElementWrapper}>
        <Text variant="label" as="label" id="card-details-label">
          {t("bookingWidget.payment.cardDetails")}
        </Text>
        <div
          ref={setCardContainer}
          className={styles.cardElement}
          aria-labelledby="card-details-label"
          data-testid="card-details-element"
        >
          <CardElement options={cardElementOptions} />
        </div>
      </div>

      <div className={styles.actions}>
        <Button variant="primary" onClick={handleSubmit} disabled={!stripe || busy}>
          {busy
            ? t("bookingWidget.payment.processing")
            : t("bookingWidget.payment.authorize", { amount: displayAmount })}
        </Button>
        {onCancel && (
          <Button variant="secondary" type="button" onClick={onCancel} disabled={busy}>
            {t("bookingWidget.payment.cancel")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function PaymentStep(props: PaymentStepProps) {
  const [stripePromise] = useState<Promise<Stripe | null>>(() =>
    loadStripe(props.stripePublishableKey)
  );

  return (
    <Elements stripe={stripePromise}>
      <CardForm
        api={props.api}
        depositConfig={props.depositConfig}
        partySize={props.partySize}
        holdId={props.holdId}
        guest={props.guest}
        venueSlug={props.venueSlug}
        onSuccess={props.onSuccess}
        onHoldExtended={props.onHoldExtended}
        existingClientSecret={props.existingClientSecret ?? null}
        onIntentCreated={props.onIntentCreated}
        onBack={props.onBack}
        onCancel={props.onCancel}
        finalizing={props.finalizing ?? false}
        finalizeError={props.finalizeError ?? null}
      />
    </Elements>
  );
}
