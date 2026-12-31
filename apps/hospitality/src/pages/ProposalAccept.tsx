import { useCallback, useMemo, useRef, useState } from "react";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
// "/pure" does not inject js.stripe.com on import; only loadStripe() does, at the payment step.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe, StripeElementsOptions } from "@stripe/stripe-js";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button, Card, ConfirmDialog, Stack, Text, TextArea } from "@mattbutlerengineering/rialto";
import {
  ApiClientError,
  type ProposalAcceptResult,
  type ProposalDeclineResult,
} from "@mbe/api-client";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { describeGuestApiError } from "../lib/describe-api-error.js";
import { toStripeLocale } from "../lib/stripe-locale.js";
import { buildStripeAppearance } from "../lib/stripe-card-style.js";
import { formatCurrencyFromCents } from "../utils/format.js";
import styles from "./ProposalAccept.module.css";

const STRIPE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "";

/** A final no, or a request to revise the terms that leaves the event open. */
type Answer = "decline" | "requestChanges";

/** What a guest sees when something went wrong: a sentence, and the raw text only behind details. */
interface Failure {
  detail: string;
  raw?: string;
  retryable: boolean;
  action: "accept" | Answer;
}

function failureOf(err: unknown, t: TFunction, action: "accept" | Answer): Failure {
  const { detail, raw, retryable } = describeGuestApiError(err, t);
  return { detail, raw, retryable, action };
}

type PaymentDue = Extract<ProposalAcceptResult, { status: "PAYMENT_REQUIRED" }>;

export interface ProposalAcceptProps {
  /** Holds the tables and starts the immediate-capture deposit (`api.reservations.acceptProposal`). */
  onAccept: () => Promise<ProposalAcceptResult>;
  /** Declines or requests changes on the proposal (`api.reservations.declineProposal`). */
  onDecline?: (
    note?: string,
    options?: { requestChanges?: boolean }
  ) => Promise<ProposalDeclineResult>;
  /** The proposal may have changed via acceptance/payment: reload and poll for webhook settlement. */
  onSettled: () => void;
  /** The proposal was declined, expired or already settled externally: reload without deposit polling. */
  onDeclined?: () => void;
  /** The formatted deposit charged on accept; null when the venue takes none. Named on the button. */
  dueToday?: string | null;
}

/** Accept & pay (or decline / request changes) for a Big Table proposal (#11814, #12878). */
export function ProposalAccept({
  onAccept,
  onDecline,
  onSettled,
  onDeclined,
  dueToday = null,
}: ProposalAcceptProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState<PaymentDue | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [declining, setDeclining] = useState(false);
  const [confirmDeclineOpen, setConfirmDeclineOpen] = useState(false);
  const [declineNote, setDeclineNote] = useState("");
  const [answering, setAnswering] = useState<Answer | null>(null);
  const acceptingRef = useRef(false);
  const decliningRef = useRef(false);

  const reloadOnly = onDeclined ?? onSettled;

  const accept = useCallback(async () => {
    if (acceptingRef.current) return;
    acceptingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await onAccept();
      if (result.status === "PAYMENT_REQUIRED") setDue(result);
      else onSettled();
    } catch (err) {
      const status = err instanceof ApiClientError ? err.statusCode : 0;
      if (status === 410 || status === 404) reloadOnly();
      else if (status === 409) {
        setError({ detail: t("proposalPage.acceptConflict"), retryable: false, action: "accept" });
      } else setError(failureOf(err, t, "accept"));
    } finally {
      acceptingRef.current = false;
      setBusy(false);
    }
  }, [onAccept, onSettled, reloadOnly, t]);

  const submitAnswer = useCallback(
    async (action: Answer) => {
      if (!onDecline || decliningRef.current) return;
      decliningRef.current = true;
      setAnswering(action);
      setError(null);
      try {
        await onDecline(declineNote.trim() || undefined, {
          requestChanges: action === "requestChanges",
        });
        reloadOnly();
      } catch (err) {
        const status = err instanceof ApiClientError ? err.statusCode : 0;
        if (status === 410 || status === 409 || status === 404) reloadOnly();
        else setError(failureOf(err, t, action));
      } finally {
        decliningRef.current = false;
        setAnswering(null);
        setConfirmDeclineOpen(false);
      }
    },
    [onDecline, declineNote, reloadOnly, t]
  );

  if (due) return <DepositForm due={due} onPaid={onSettled} />;

  return (
    <Stack gap="sm">
      {error ? (
        <ErrorRetryBanner
          error={error.detail}
          details={error.raw}
          onRetry={
            error.retryable
              ? () => void (error.action === "accept" ? accept() : submitAnswer(error.action))
              : undefined
          }
        />
      ) : null}
      {declining ? (
        <Card>
          <Stack gap="sm" className={styles.declineBox}>
            <Text variant="label" color="primary">
              {t("proposalPage.declineFormHeading")}
            </Text>
            <TextArea
              label={t("proposalPage.declineNoteLabel")}
              placeholder={t("proposalPage.declineNotePlaceholder")}
              rows={3}
              value={declineNote}
              onChange={(e) => setDeclineNote(e.target.value)}
            />
            <div className={styles.declineActions}>
              <Button
                variant="ghost"
                disabled={answering !== null}
                onClick={() => {
                  setDeclining(false);
                  setError(null);
                }}
              >
                {t("proposalPage.declineBack")}
              </Button>
              <Button
                variant="secondary"
                disabled={answering !== null}
                onClick={() => setConfirmDeclineOpen(true)}
                isLoading={answering === "decline"}
                loadingText={t("proposalPage.declining")}
              >
                {t("proposalPage.declineConfirm")}
              </Button>
              <Button
                variant="primary"
                disabled={answering !== null}
                onClick={() => void submitAnswer("requestChanges")}
                isLoading={answering === "requestChanges"}
                loadingText={t("proposalPage.declining")}
              >
                {t("proposalPage.requestChanges")}
              </Button>
            </div>
          </Stack>
        </Card>
      ) : (
        <div className={styles.actionRow}>
          <Button
            variant="primary"
            onClick={() => void accept()}
            isLoading={busy}
            loadingText={t("proposalPage.accepting")}
          >
            {dueToday
              ? t("proposalPage.acceptAndPay", { amount: dueToday })
              : t("proposalPage.acceptNoDeposit")}
          </Button>
          {onDecline ? (
            <Button variant="secondary" onClick={() => setDeclining(true)} disabled={busy}>
              {t("proposalPage.declineAction")}
            </Button>
          ) : null}
        </div>
      )}
      <ConfirmDialog
        open={confirmDeclineOpen}
        variant="destructive"
        title={t("proposalPage.declineDialogTitle")}
        description={t("proposalPage.declineDialogDescription")}
        confirmLabel={t("proposalPage.declineDialogConfirm")}
        cancelLabel={t("proposalPage.declineDialogCancel")}
        isPending={answering === "decline"}
        onConfirm={() => void submitAnswer("decline")}
        onCancel={() => {
          if (answering === null) setConfirmDeclineOpen(false);
        }}
      />
    </Stack>
  );
}

function DepositForm({ due, onPaid }: { due: PaymentDue; onPaid: () => void }) {
  const locale = toStripeLocale(useTranslation().i18n.language);
  const [stripePromise] = useState<Promise<Stripe | null>>(() =>
    loadStripe(STRIPE_KEY, { locale })
  );
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const appearance = useMemo(() => buildStripeAppearance(containerEl), [containerEl]);
  const elementsOptions: StripeElementsOptions = useMemo(
    () => ({ clientSecret: due.clientSecret, appearance, locale }),
    [due.clientSecret, appearance, locale]
  );

  return (
    <div ref={setContainerEl}>
      <Elements key={due.clientSecret} stripe={stripePromise} options={elementsOptions}>
        <PaymentForm due={due} onPaid={onPaid} />
      </Elements>
    </div>
  );
}

function PaymentForm({ due, onPaid }: { due: PaymentDue; onPaid: () => void }) {
  const { t, i18n } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const payingRef = useRef(false);
  const amount = formatCurrencyFromCents(
    due.amountCents,
    due.currency.toUpperCase(),
    i18n.language
  );

  const pay = useCallback(async () => {
    if (!stripe || !elements || payingRef.current) return;
    payingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: "if_required",
      });
      if (result.error) {
        // Stripe words its own refusals for the guest; its error is not an API error (#15474).
        setError({
          detail: result.error.message || t("bookingWidget.payment.failed"),
          retryable: true,
          action: "accept",
        });
      } else onPaid();
    } catch (err) {
      setError(failureOf(err, t, "accept"));
    } finally {
      payingRef.current = false;
      setBusy(false);
    }
  }, [stripe, elements, onPaid, t]);

  return (
    <Stack gap="sm">
      <Text variant="caption" color="secondary">
        {t("proposalPage.payNotice", { amount })}
      </Text>
      {error ? <ErrorRetryBanner error={error.detail} details={error.raw} /> : null}
      <Text variant="label" as="label" id="proposal-card-label">
        {t("bookingWidget.payment.cardDetails")}
      </Text>
      <div className={styles.card} aria-labelledby="proposal-card-label">
        <PaymentElement />
      </div>
      <Button
        onClick={() => void pay()}
        disabled={!stripe || !elements || busy}
        isLoading={busy}
        loadingText={t("bookingWidget.payment.processing")}
      >
        {t("proposalPage.payDeposit", { amount })}
      </Button>
    </Stack>
  );
}
