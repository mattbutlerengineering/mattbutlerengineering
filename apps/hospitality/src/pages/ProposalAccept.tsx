import { useCallback, useState } from "react";
import { Elements, CardElement, useStripe, useElements } from "@stripe/react-stripe-js";
// "/pure" does not inject js.stripe.com on import; only loadStripe() does, at the payment step.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe } from "@stripe/stripe-js";
import { useTranslation } from "react-i18next";
import { Alert, Button, Stack, Text } from "@mattbutlerengineering/rialto";
import { ApiClientError, type ProposalAcceptResult } from "@mbe/api-client";
import { formatCurrencyFromCents } from "../utils/format.js";
import styles from "./ProposalAccept.module.css";

const STRIPE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "";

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
  const [error, setError] = useState<string | null>(null);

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
      else
        setError(status === 409 ? t("proposalPage.acceptConflict") : t("proposalPage.acceptError"));
    } finally {
      setBusy(false);
    }
  }, [onAccept, onSettled, t]);

  if (due) return <DepositForm due={due} onPaid={onSettled} />;

  return (
    <Stack gap="sm">
      {error ? <Alert variant="error">{error}</Alert> : null}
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
  const [error, setError] = useState<string | null>(null);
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
    if (result.error) setError(result.error.message ?? t("bookingWidget.payment.failed"));
    else onPaid();
  }, [stripe, elements, due.clientSecret, onPaid, t]);

  return (
    <Stack gap="sm">
      <Text variant="caption" color="secondary">
        {t("bookingWidget.payment.authorizeNotice", { amount })}
      </Text>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <Text variant="label" as="label" id="proposal-card-label">
        {t("bookingWidget.payment.cardDetails")}
      </Text>
      <div className={styles.card} aria-labelledby="proposal-card-label">
        <CardElement
          options={{
            style: {
              base: {
                fontSize: "16px",
                color: "var(--rialto-text-primary)",
                "::placeholder": { color: "var(--rialto-text-tertiary)" },
              },
            },
          }}
        />
      </div>
      <Button onClick={() => void pay()} disabled={!stripe || busy}>
        {busy
          ? t("bookingWidget.payment.processing")
          : t("bookingWidget.payment.authorize", { amount })}
      </Button>
    </Stack>
  );
}
