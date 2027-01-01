import { useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Alert, Button, Dialog, Stack, Text } from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import { describeBookingError, type ApiErrorDescription } from "../../lib/describe-api-error.js";
import styles from "./MarkNoShowDialog.module.css";

interface MarkNoShowDialogProps {
  guestName: string | null;
  /** Rejects on failure — the dialog owns showing it (architecture § Dialog contracts). */
  onConfirm: (despiteSeating: boolean) => Promise<void>;
  onClose: () => void;
}

/**
 * Confirms the CONFIRMED → NO_SHOW transition before firing it — the backend
 * (`recordNoShow`, `services/reservations`) resolves any held deposit against
 * the venue's no-show fee policy via the existing Stripe capture path: a
 * 100% fee forfeits the full deposit, a partial fee captures only the
 * disclosed portion and refunds the rest, and a 0% fee cancels the hold
 * outright (#5719 items 5-6, M4, LOW) — so the guest is not always charged
 * the full amount, or charged at all. Whatever happens is real and
 * irreversible. The dialog itself does not fetch the deposit (the
 * reservation's deposit is shown alongside it by StaffDepositSection in
 * ReservationDetails/ReservationSheet, backed by
 * `GET /deposits?reservationId=`), so the disclosure below is conditional
 * rather than asserting a charge that may not exist.
 *
 * Modeled on `CancelReservationDialog`'s "dialog owns its failure" contract:
 * a rejected `onConfirm` becomes an `ErrorRetryBanner`, the dialog stays
 * open, and focus returns to Mark No-Show so pressing again re-attempts the
 * same request — NOT idempotent: the backend's NO_SHOW state is terminal, so
 * if the first attempt actually succeeded server-side (e.g. its response was
 * lost) a retry gets a 409 Conflict rather than a silent no-op.
 */
export function MarkNoShowDialog({ guestName, onConfirm, onClose }: MarkNoShowDialogProps) {
  const { t } = useTranslation();
  const [isLoading, setIsLoading] = useState(false);
  /** The server has the party on record as seated: pressing again says that it never sat (#15086). */
  const [isSeatedOnRecord, setIsSeatedOnRecord] = useState(false);
  const [failure, setFailure] = useState<ApiErrorDescription | null>(null);

  const confirmRef = useRef<HTMLButtonElement>(null);
  const confirmingRef = useRef(false);
  const { focusAfter } = useFocusAfter();

  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };

  const displayName = guestName ?? t("timeline.guest");

  const handleConfirm = async () => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setIsLoading(true);
    setFailure(null);
    try {
      await onConfirm(isSeatedOnRecord);
    } catch (err) {
      if (err instanceof ApiClientError && err.problemDetails.code === "party-was-seated") {
        setIsSeatedOnRecord(true);
      } else setFailure(describeBookingError(err));
      if (confirmRef.current)
        focusAfter({ kind: "element", element: confirmRef.current }, UNLESS_COVERED);
    } finally {
      confirmingRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <Dialog
      open
      onClose={dismiss}
      title={t("timeline.noShowDialog.title")}
      footer={
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onClose} disabled={isLoading}>
            {t("timeline.noShowDialog.keep")}
          </Button>
          <Button
            ref={confirmRef}
            variant="primary"
            onClick={() => void handleConfirm()}
            isLoading={isLoading}
            loadingText={t("timeline.noShowDialog.marking")}
          >
            {t(
              isSeatedOnRecord
                ? "timeline.noShowDialog.confirmNeverSat"
                : "timeline.noShowDialog.confirm"
            )}
          </Button>
        </div>
      }
    >
      <Stack gap="lg">
        <Text variant="body" color="secondary">
          <Trans
            i18nKey="timeline.noShowDialog.body"
            components={{ guest: <strong>{displayName}</strong> }}
          />
        </Text>

        {isSeatedOnRecord && (
          <Alert variant="warning" title={t("timeline.noShowDialog.seatedTitle")}>
            {t("timeline.noShowDialog.seated")}
          </Alert>
        )}

        {failure && (
          <ErrorRetryBanner
            title={t("timeline.noShowDialog.failed")}
            error={failure.detail}
            details={failure.raw}
          />
        )}
      </Stack>
    </Dialog>
  );
}
