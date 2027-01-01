import { useState, useRef } from "react";
import type { TFunction } from "i18next";
import { Trans, useTranslation } from "react-i18next";
import { Button, Dialog, Select, TextArea, Stack, Text } from "@mattbutlerengineering/rialto";
import type { CancellationQuote } from "../../hooks/useCancellationQuote.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import {
  describeBookingError,
  describeGuestApiError,
  type ApiErrorDescription,
} from "../../lib/describe-api-error.js";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges.js";
import styles from "./CancelReservationDialog.module.css";

interface CancelReservationDialogProps {
  reservationId: string;
  guestName: string | null;
  /** Rejects on failure — the dialog owns showing it (architecture § Dialog contracts). */
  onConfirm: (reason: string, note: string) => Promise<void>;
  onClose: () => void;
  /** Fee quote (evaluated fee + display label). When provided, shows the fee before confirm. */
  quote?: CancellationQuote | null;
  /** One table of a Big Table event: the deposit covers the event, so no fee is quoted (#14702). */
  isEventTable?: boolean;
  /** The event's own deposit, formatted, when this table is the one it is recorded on. */
  eventDepositLabel?: string | null;
  /** The deposit or its terms could not be read: warn, since a fee may still be kept. */
  isFeeUnknown?: boolean;
  /** The deposit is still being read: confirming waits, so the fee is seen and noted first. */
  isFeeLoading?: boolean;
  /** `guest` (manage-reservation page) hides the staff reason select and records `guest_cancelled`. */
  variant?: "staff" | "guest";
}

const CANCELLATION_REASONS = [
  { value: "guest_cancelled", labelKey: "timeline.cancel.reasons.guestCancelled" },
  { value: "no_show", labelKey: "timeline.cancel.reasons.noShow" },
  { value: "restaurant_cancelled", labelKey: "timeline.cancel.reasons.restaurantCancelled" },
  { value: "other", labelKey: "timeline.cancel.reasons.other" },
] as const;

/** A conflict here never means a time was taken, which is what the shared guest sentence says. */
function describeGuestCancelError(err: unknown, t: TFunction): ApiErrorDescription {
  const described = describeGuestApiError(err, t);
  return described.detail === t("guestApiError.conflict")
    ? { ...described, detail: t("guestApiError.cancelConflict") }
    : described;
}

/**
 * The dialog owns its failure and nothing else: a rejected `onConfirm` becomes an
 * `ErrorRetryBanner` above the actions, the buttons return to rest, reason and note stay, and
 * focus lands back on Cancel Reservation — pressing again is the retry. Focus return on close is
 * the page's (`useFocusAfter`, captured at event time), so there is no restore code here.
 */
export function CancelReservationDialog({
  reservationId: _reservationId,
  guestName,
  onConfirm,
  onClose,
  quote,
  isEventTable = false,
  eventDepositLabel,
  isFeeUnknown = false,
  isFeeLoading = false,
  variant = "staff",
}: CancelReservationDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<string>(variant === "guest" ? "guest_cancelled" : "");
  const [reasonMissing, setReasonMissing] = useState(false);
  const [note, setNote] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [failure, setFailure] = useState<ApiErrorDescription | null>(null);

  const confirmRef = useRef<HTMLButtonElement>(null);
  const confirmingRef = useRef(false);
  const reasonRef = useRef<HTMLDivElement>(null);
  const { focusAfter } = useFocusAfter();

  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };

  const displayName = guestName ?? t("timeline.guest");
  const reasonOptions = CANCELLATION_REASONS.map(({ value, labelKey }) => ({
    value,
    label: t(labelKey),
  }));

  const handleConfirm = async () => {
    if (confirmingRef.current) return;
    if (!reason) {
      setReasonMissing(true);
      reasonRef.current?.querySelector("button")?.focus();
      return;
    }
    confirmingRef.current = true;
    setIsLoading(true);
    setFailure(null);
    try {
      await onConfirm(reason, note);
    } catch (err) {
      setFailure(
        variant === "guest" ? describeGuestCancelError(err, t) : describeBookingError(err)
      );
      if (confirmRef.current)
        focusAfter({ kind: "element", element: confirmRef.current }, UNLESS_COVERED);
    } finally {
      confirmingRef.current = false;
      setIsLoading(false);
    }
  };

  const hasUnsavedChanges = useUnsavedChanges({ reason, note });

  return (
    <Dialog
      open
      onClose={dismiss}
      hasUnsavedChanges={hasUnsavedChanges && !isLoading}
      title={t("timeline.cancel.title")}
      footer={
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onClose} disabled={isLoading}>
            {t("timeline.cancel.keep")}
          </Button>
          <Button
            ref={confirmRef}
            variant="primary"
            onClick={handleConfirm}
            disabled={isFeeLoading}
            isLoading={isLoading}
            loadingText={t("timeline.cancel.cancelling")}
          >
            {t("timeline.cancel.confirm")}
          </Button>
        </div>
      }
    >
      <Stack gap="lg">
        <Text variant="body" color="secondary">
          <Trans
            i18nKey="timeline.cancel.intro"
            components={{ guest: <strong>{displayName}</strong> }}
          />
        </Text>

        {isEventTable && (
          <div className={styles.feeBanner}>
            <Stack gap="xs">
              <Text variant="caption">{t("timeline.cancel.eventTable")}</Text>
              {eventDepositLabel && (
                <Text variant="caption">
                  {t("timeline.cancel.eventDeposit", { amount: eventDepositLabel })}
                </Text>
              )}
            </Stack>
          </div>
        )}

        {quote && !isEventTable && (
          <div
            className={`${styles.feeBanner} ${quote.fee.feeType !== "none" ? styles.feeBannerWarning : ""}`}
            data-testid="cancellation-fee-banner"
          >
            <Text variant="caption">{quote.label}</Text>
          </div>
        )}

        {!quote && isFeeUnknown && !isEventTable && (
          <div className={`${styles.feeBanner} ${styles.feeBannerWarning}`}>
            <Text variant="caption">
              {t(
                variant === "staff"
                  ? "timeline.cancel.depositUnknown"
                  : "timeline.cancel.feeUnknown"
              )}
            </Text>
          </div>
        )}

        <Stack gap="md">
          {variant === "staff" && (
            <Select
              ref={reasonRef}
              label={t("timeline.cancel.reasonLabel")}
              placeholder={t("timeline.cancel.reasonPlaceholder")}
              required
              error={reasonMissing}
              hint={reasonMissing ? t("timeline.cancel.reasonRequired") : undefined}
              value={reason}
              onChange={(next) => {
                setReason(next);
                setReasonMissing(false);
              }}
              options={reasonOptions}
              disabled={isLoading}
            />
          )}

          <TextArea
            label={t("timeline.cancel.noteLabel")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder={t("timeline.cancel.notePlaceholder")}
            disabled={isLoading}
          />
        </Stack>

        {failure && (
          <ErrorRetryBanner
            title={t("timeline.cancel.failed")}
            error={failure.detail}
            details={failure.raw}
          />
        )}
      </Stack>
    </Dialog>
  );
}
