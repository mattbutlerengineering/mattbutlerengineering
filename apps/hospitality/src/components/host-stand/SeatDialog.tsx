import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Text } from "@mattbutlerengineering/rialto";
import type { Table, WaitlistEntry } from "@mbe/types";

export interface SeatDialogProps {
  /** A waitlist party carries `status` and `guestPhone`; an arrival only a name and size. */
  entry: Pick<WaitlistEntry, "guestName" | "partySize"> &
    Partial<Pick<WaitlistEntry, "status" | "guestPhone">>;
  table: Table;
  isSeating: boolean;
  /** The live feed is down: the plan the host dropped on may be out of date. */
  isStale: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** Texts the guest "table is ready". Omitted = no "Text them first" action. */
  onNotify?: () => void;
  isNotifying?: boolean;
  /** Why the last text failed, already in the host's words; the dialog stays open for a retry. */
  notifyError?: string | null;
}

/** Confirm step after dropping a waiting party on a table that fits it. */
export function SeatDialog({
  entry,
  table,
  isSeating,
  isStale,
  onConfirm,
  onClose,
  onNotify,
  isNotifying = false,
  notifyError = null,
}: SeatDialogProps) {
  const { t } = useTranslation();
  const [confirmingText, setConfirmingText] = useState(false);
  const busy = isSeating || isNotifying;
  const handleClose = () => {
    if (!busy) onClose();
  };
  // A text is only possible while the party is still `waiting` (the server refuses `notified`).
  const canOfferText = onNotify !== undefined && entry.status === "waiting";
  const hasPhone = !canOfferText || (entry.guestPhone ?? "").trim().length > 0;

  const seatFooter = (
    <>
      <Button type="button" variant="ghost" onClick={handleClose} disabled={busy}>
        {t("hostStand.seat.cancel")}
      </Button>
      {canOfferText && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setConfirmingText(true)}
          disabled={isSeating || !hasPhone}
          aria-describedby={hasPhone ? undefined : "seat-dialog-no-phone"}
        >
          {t("hostStand.seat.textFirst")}
        </Button>
      )}
      <Button type="button" variant="primary" onClick={onConfirm} disabled={busy}>
        {isSeating ? t("hostStand.seat.seating") : t("hostStand.seat.confirm")}
      </Button>
    </>
  );
  const textFooter = (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => setConfirmingText(false)}
        disabled={isNotifying}
      >
        {t("hostStand.seat.textBack")}
      </Button>
      <Button type="button" variant="primary" onClick={onNotify} disabled={isNotifying}>
        {isNotifying ? t("hostStand.seat.texting") : t("hostStand.seat.textSend")}
      </Button>
    </>
  );

  return (
    <Dialog
      open
      onClose={handleClose}
      title={t("hostStand.seat.title", {
        name: entry.guestName,
        size: entry.partySize,
        table: table.tableNumber || table.name,
      })}
      footer={confirmingText && canOfferText ? textFooter : seatFooter}
    >
      {isStale && (
        <Text role="status" color="secondary">
          {t("hostStand.seat.stale")}
        </Text>
      )}
      {canOfferText && !hasPhone && (
        <Text id="seat-dialog-no-phone" color="secondary">
          {t("hostStand.seat.textFirstNoPhone")}
        </Text>
      )}
      {confirmingText && canOfferText && (
        <Text color="primary">{t("hostStand.seat.textConfirm", { name: entry.guestName })}</Text>
      )}
      {notifyError && <Text color="secondary">{notifyError}</Text>}
    </Dialog>
  );
}
