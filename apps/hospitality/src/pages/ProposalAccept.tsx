import { useCallback, useMemo, useState } from "react";
import { Elements, CardElement, useStripe, useElements } from "@stripe/react-stripe-js";
// "/pure" does not inject js.stripe.com on import; only loadStripe() does, at the payment step.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe } from "@stripe/stripe-js";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button, Stack, Text } from "@mattbutlerengineering/rialto";
import { ApiClientError, type ProposalAcceptResult } from "@mbe/api-client";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { buildStripeCardElementOptions } from "../lib/stripe-card-style.js";
import { formatCurrencyFromCents } from "../utils/format.js";
import styles from "./ProposalAccept.module.css";

const STRIPE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "";

/** What a guest sees when something went wrong: a sentence, and the raw text only behind details. */
interface Failure {
  detail: string;
  raw?: string;
  retryable: boolean;
}

function failureOf(err: unknown, t: TFunction): Failure {
  const { detail, raw, retryable } = describeApiError(err, t);
  return { detail, raw, retryable };
}

type PaymentDue = Extract<ProposalAcceptResult, { status: "PAYMENT_REQUIRED" }>;

export interface ProposalAcceptProps {
  /** Holds the tables and starts the deposit (`api.reservations.acceptProposal`). */
  onAccept: () => Promise<ProposalAcceptResult>;
  /** The proposal may have changed (accepted, expired, deposit sent): reload it. */
  onSettled: () => void;
}

/** Accept & pay for a Big Table proposal (#11814). The server accepts it only once the deposit is held. */
export function ProposalAccept({ onAccept, onSettled }: ProposalAcceptProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState<PaymentDue | null>(null);
  const [error, setError] = useState<Failure | null>(null);

  const accept = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await onAccept();
      if (result.status === "PAYMENT_REQUIRED") setDue(result);
      else onSettled();
    } catch (err) {
      const status = err instanceof ApiClientError ? err.statusCode : 0;
      if (status === 410) onSettled();
      else if (status === 409) {
        setError({ detail: t("proposalPage.acceptConflict"), retryable: false });
      } else setError(failureOf(err, t));
    } finally {
      setBusy(false);
    }
  }, [onAccept, onSettled, t]);

  if (due) return <DepositForm due={due} onPaid={onSettled} />;

  return (
    <Stack gap="sm">
      {error ? (
        <ErrorRetryBanner
          error={error.detail}
          details={error.raw}
          onRetry={error.retryable ? () => void accept() : undefined}
        />
      ) : null}
      <Button onClick={() => void accept()} disabled={busy}>
        {busy ? t("proposalPage.accepting") : t("proposalPage.accept")}
      </Button>
    </Stack>
  );
}

function DepositForm({ due, onPaid }: { due: PaymentDue; onPaid: () => void }) {
  const [stripePromise] = useState<Promise<Stripe | null>>(() => loadStripe(STRIPE_KEY));
  return (
    <Elements stripe={stripePromise}>
      <CardForm due={due} onPaid={onPaid} />
    </Elements>
  );
}

function CardForm({ due, onPaid }: { due: PaymentDue; onPaid: () => void }) {
  const { t, i18n } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [cardContainer, setCardContainer] = useState<HTMLDivElement | null>(null);
  const cardOptions = useMemo(() => buildStripeCardElementOptions(cardContainer), [cardContainer]);
  const amount = formatCurrencyFromCents(
    due.amountCents,
    due.currency.toUpperCase(),
    i18n.language
  );

  const pay = useCallback(async () => {
    const card = elements?.getElement(CardElement);
    if (!stripe || !card) return;
    setBusy(true);
    setError(null);
    const result = await stripe.confirmCardPayment(due.clientSecret, {
      payment_method: { card },
    });
    setBusy(false);
    if (result.error) setError(failureOf(result.error, t));
    else onPaid();
  }, [stripe, elements, due.clientSecret, onPaid, t]);

  return (
    <Stack gap="sm">
      <Text variant="caption" color="secondary">
        {t("bookingWidget.payment.authorizeNotice", { amount })}
      </Text>
      {error ? <ErrorRetryBanner error={error.detail} details={error.raw} /> : null}
      <Text variant="label" as="label" id="proposal-card-label">
        {t("bookingWidget.payment.cardDetails")}
      </Text>
      <div ref={setCardContainer} className={styles.card} aria-labelledby="proposal-card-label">
        <CardElement options={cardOptions} />
      </div>
      <Button onClick={() => void pay()} disabled={!stripe || busy}>
        {busy
          ? t("bookingWidget.payment.processing")
          : t("bookingWidget.payment.authorize", { amount })}
      </Button>
    </Stack>
  );
}
