import { useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button, ConfirmDialog, Input, Alert, Text, useToast } from "@mattbutlerengineering/rialto";
import { takesDepositsIn, type DepositStatusView } from "@mbe/types";
import {
  useCreateDeposit,
  useRetryDepositRefund,
  useSettleDepositRefund,
} from "../../hooks/useDeposits.js";
import { describeBookingError, type ApiErrorDescription } from "../../lib/describe-api-error.js";
import { currencyMinorUnits, currencySymbol, formatCurrencyFromCents } from "../../utils/format.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useIsAdmin } from "../../hooks/useIsAdmin.js";
import { depositStatusWord } from "./status-keys.js";
import { parseAmountToCents } from "../events/parse-amount.js";
import styles from "./StaffDepositSection.module.css";

interface StaffDepositSectionProps {
  reservationId: string;
  existingDeposit?: DepositStatusView | null;
  /** True while the `GET /api/v1/reservations/:id/deposit-status` lookup is in flight. */
  isLoading?: boolean;
  /** A failure from that same lookup — distinct from the create-deposit form's own `error` state. */
  fetchError?: unknown;
}

export function StaffDepositSection({
  reservationId,
  existingDeposit,
  isLoading,
  fetchError,
}: StaffDepositSectionProps) {
  const { t } = useTranslation();
  const createDeposit = useCreateDeposit();
  const retryRefund = useRetryDepositRefund();
  const settleRefund = useSettleDepositRefund();
  const fmt = useVenueFormat();
  const isAdmin = useIsAdmin();
  const { toast } = useToast();
  const [amountInput, setAmountInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [retryError, setRetryError] = useState<ApiErrorDescription | null>(null);
  const [hasFailedAgain, setHasFailedAgain] = useState(false);
  const [settleError, setSettleError] = useState<ApiErrorDescription | null>(null);
  /** What was already paid another way when that error came: only more than this answers it. */
  const [settledAtError, setSettledAtError] = useState(0);
  const [isConfirmingSettle, setIsConfirmingSettle] = useState(false);

  const isCreating = createDeposit.isPending;

  // Every hook must run before any early return below (rules-of-hooks) — the
  // lookup-state branches short-circuit rendering, not hook order.
  const handleCollect = useCallback(async () => {
    const amountCents = parseAmountToCents(amountInput, fmt.currency);
    if (amountCents === null || amountCents <= 0) {
      setError(t("timeline.deposit.invalidAmount"));
      return;
    }
    setError(null);

    try {
      await createDeposit.mutateAsync({
        reservationId,
        amountCents,
        currency: fmt.currency.toLowerCase(),
      });
      setShowForm(false);
    } catch (err) {
      setError(describeBookingError(err).detail);
    }
  }, [amountInput, reservationId, createDeposit, fmt.currency, t]);

  const clearRefundErrors = () => {
    setRetryError(null);
    setHasFailedAgain(false);
    setSettleError(null);
  };

  const handleRetryRefund = async () => {
    clearRefundErrors();
    try {
      const deposit = await retryRefund.mutateAsync({ reservationId });
      setHasFailedAgain(!!deposit?.refundOwedCents);
    } catch (err) {
      setRetryError(describeBookingError(err));
    }
  };

  const handleSettleRefund = async (refundOwedCents: number, currency: string) => {
    setIsConfirmingSettle(false);
    clearRefundErrors();
    try {
      await settleRefund.mutateAsync({ reservationId, refundOwedCents });
      toast({
        title: t("timeline.deposit.refundSettled", {
          amount: formatCurrencyFromCents(refundOwedCents, currency, fmt.locale),
        }),
        variant: "success",
      });
    } catch (err) {
      setSettleError(describeBookingError(err));
      setSettledAtError(existingDeposit?.refundSettledCents ?? 0);
    }
  };

  // The lookup owns this section's visibility before anything else does: a
  // stale fetchError from a prior render must never outrank a fresh
  // isLoading, and neither may fall through to the "+ Collect Deposit"
  // prompt — that would offer to create a second deposit while the read that
  // would have found the first one is still in flight or failed (#5725 LOW-4).
  if (isLoading) {
    return null;
  }

  if (fetchError) {
    const described = describeBookingError(fetchError);
    if (described.category === "forbidden") {
      return null;
    }
    return (
      <div className={styles.section}>
        <Alert variant="error" title={t("alertTitle.depositLoadFailed")}>
          {described.detail}
        </Alert>
      </div>
    );
  }

  if (existingDeposit) {
    const owedCents = existingDeposit.refundOwedCents ?? 0;
    const settledCents = existingDeposit.refundSettledCents ?? 0;
    // A refusal stays when the reload shows nothing owed: a colleague may have settled it. Any
    // other failure left the outcome open, and nothing owed answers it.
    const isStillTrue = (failure: ApiErrorDescription) =>
      owedCents > 0 || failure.category === "conflict";
    const isRefundBusy = retryRefund.isPending || settleRefund.isPending;
    // A partly refunded deposit counts only what came on top of the planned refund here.
    const paidBackCents =
      (existingDeposit.postCaptureRefundCents ?? 0) -
      (existingDeposit.status === "applied" ? owedCents + settledCents : 0);
    return (
      <div className={styles.section}>
        <Text variant="label" as="h4">
          {t("timeline.deposit.title")}
        </Text>
        <div className={styles.statusRow}>
          <Text variant="caption" color="secondary">
            {t("timeline.deposit.statusLine", {
              amount: formatCurrencyFromCents(
                existingDeposit.amountCents,
                existingDeposit.currency,
                fmt.locale
              ),
              status: existingDeposit.upgradeFeeChargedCents
                ? t("timeline.deposit.upgradeFeeCharged", {
                    charged: formatCurrencyFromCents(
                      existingDeposit.upgradeFeeChargedCents,
                      existingDeposit.currency,
                      fmt.locale
                    ),
                  })
                : (depositStatusWord(existingDeposit.status, t) ?? existingDeposit.status),
            })}
          </Text>
        </div>
        {/* A refund issued in the Stripe dashboard after our own capture is
            reconciled onto the row without changing its status (#5725 item 2). */}
        {paidBackCents > 0 && (
          <Text variant="caption" color="secondary">
            {t("timeline.deposit.refundedVia", {
              amount: formatCurrencyFromCents(paidBackCents, existingDeposit.currency, fmt.locale),
            })}
          </Text>
        )}
        {settledCents > 0 && (
          <Text variant="caption" color="secondary">
            {t("timeline.deposit.refundSettled", {
              amount: formatCurrencyFromCents(settledCents, existingDeposit.currency, fmt.locale),
            })}
          </Text>
        )}
        {owedCents > 0 && (
          <Alert variant="warning" title={t("alertTitle.refundReturned")}>
            {t(isAdmin ? "timeline.deposit.refundOwed" : "timeline.deposit.refundOwedAskAdmin", {
              amount: formatCurrencyFromCents(owedCents, existingDeposit.currency, fmt.locale),
            })}
          </Alert>
        )}
        {owedCents > 0 && hasFailedAgain && (
          <Alert variant="error" title={t("alertTitle.refundNotSent")}>
            {t("timeline.deposit.refundFailedAgain")}
          </Alert>
        )}
        {retryError && isStillTrue(retryError) && (
          <Alert variant="error" title={t("alertTitle.refundNotSent")}>
            {retryError.detail}
          </Alert>
        )}
        {/* Nothing owed can also mean Stripe sent it: only "paid another way" shows this was saved. */}
        {settleError && (settledCents <= settledAtError || isStillTrue(settleError)) && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {settleError.detail}
          </Alert>
        )}
        {owedCents > 0 && isAdmin && (
          <div className={styles.formActions}>
            <ConfirmDialog
              open={isConfirmingSettle}
              variant="destructive"
              title={t("timeline.deposit.settleConfirm.title")}
              description={t("timeline.deposit.settleConfirm.description", {
                amount: formatCurrencyFromCents(owedCents, existingDeposit.currency, fmt.locale),
              })}
              confirmLabel={t("timeline.deposit.settleConfirm.confirm")}
              cancelLabel={t("timeline.deposit.settleConfirm.cancel")}
              onConfirm={() => void handleSettleRefund(owedCents, existingDeposit.currency)}
              onCancel={() => setIsConfirmingSettle(false)}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsConfirmingSettle(true)}
              disabled={isRefundBusy}
            >
              {t("timeline.deposit.paidAnotherWay")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleRetryRefund}
              disabled={isRefundBusy}
              isLoading={retryRefund.isPending}
              loadingText={t("timeline.deposit.refundSending")}
            >
              {t("timeline.deposit.refundAgain")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (showForm) {
    return (
      <div className={styles.section}>
        <Text variant="label" as="h4">
          {t("timeline.deposit.collectTitle")}
        </Text>
        {error && (
          <Alert variant="error" title={t("alertTitle.depositCollectFailed")}>
            {error}
          </Alert>
        )}
        <div className={styles.formRow}>
          <Input
            label={t("timeline.deposit.amountLabel", {
              symbol: currencySymbol(fmt.currency, fmt.locale),
            })}
            type="text"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder={(25).toFixed(currencyMinorUnits(fmt.currency))}
            disabled={isCreating}
          />
        </div>
        <div className={styles.formActions}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowForm(false)}
            disabled={isCreating}
          >
            {t("timeline.deposit.cancel")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleCollect}
            disabled={isCreating || !amountInput}
            isLoading={isCreating}
            loadingText={t("timeline.deposit.saving")}
          >
            {t("timeline.deposit.create")}
          </Button>
        </div>
      </div>
    );
  }

  // Creating a deposit moves money, so the server keeps it admin-only. Offering
  // the button to anyone else only produced a 403 (Sentry HOSPITALITY-17).
  if (!isAdmin || !takesDepositsIn(fmt.currency)) {
    return null;
  }

  return (
    <div className={styles.section}>
      <Button variant="ghost" size="sm" onClick={() => setShowForm(true)}>
        {t("timeline.deposit.collect")}
      </Button>
    </div>
  );
}
