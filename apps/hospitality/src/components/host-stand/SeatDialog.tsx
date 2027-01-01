import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, Table, WaitlistEntry } from "@mbe/types";
import { GuestAllergies } from "../crm/GuestAllergies.js";
import { BookingWishes } from "../timeline/BookingWishes.js";
import { SpecialRequestsTicket } from "../timeline/SpecialRequestsTicket.js";
import { hasUsablePhone, type NotifyOutcome } from "./useTextGuest.js";

export interface SeatDialogProps {
  entry: Pick<WaitlistEntry, "guestName" | "partySize"> &
    Partial<Pick<WaitlistEntry, "status" | "guestPhone">>;
  /** The booking being seated; its allergies, requests and wishes show before the Host confirms. */
  reservation?: Reservation;
  /** A single table, or the join the party takes. */
  table: Pick<Table, "name"> & Partial<Pick<Table, "tableNumber">>;
  isSeating: boolean;
  /** The live feed is down: the plan the host dropped on may be out of date. */
  isStale: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** Texts the party "your table is ready". Omitted = no text action. A text costs money, so it is confirmed first. */
  onTextFirst?: () => Promise<NotifyOutcome>;
}

type Step = "choose" | "confirm";
type Notice = "already-texted" | "gone" | { readonly failed: string };

/** Confirm step after dropping a waiting party on a table that fits it. */
export function SeatDialog({
  entry,
  reservation,
  table,
  isSeating,
  isStale,
  onConfirm,
  onClose,
  onTextFirst,
}: SeatDialogProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("choose");
  const [isTexting, setIsTexting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const textingRef = useRef(false);
  const busy = isSeating || isTexting;
  const name = entry.guestName;

  const handleClose = () => {
    if (!busy) onClose();
  };

  const handleSendText = async () => {
    if (!onTextFirst || textingRef.current) return;
    textingRef.current = true;
    setIsTexting(true);
    setNotice(null);
    try {
      const outcome = await onTextFirst();
      if (outcome.kind === "sent") onClose();
      else if (outcome.kind === "already-texted") setNotice("already-texted");
      else if (outcome.kind === "gone") setNotice("gone");
      else if (outcome.kind === "failed") setNotice({ failed: outcome.detail });
    } finally {
      textingRef.current = false;
      setIsTexting(false);
    }
  };

  const canOfferText = onTextFirst !== undefined && entry.status === "waiting";
  const phoneOk = hasUsablePhone(entry.guestPhone ?? "");
  const noPhoneId = "seat-dialog-no-phone";

  const chooseFooter = (
    <>
      <Button type="button" variant="ghost" onClick={handleClose} disabled={busy}>
        {t("hostStand.seat.cancel")}
      </Button>
      {canOfferText && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setNotice(null);
            setStep("confirm");
          }}
          disabled={busy || !phoneOk}
          aria-describedby={phoneOk ? undefined : noPhoneId}
        >
          {t("hostStand.text.action")}
        </Button>
      )}
      <Button
        type="button"
        variant="primary"
        onClick={onConfirm}
        disabled={busy}
        isLoading={isSeating}
        loadingText={t("hostStand.seat.seating")}
      >
        {t("hostStand.seat.confirm")}
      </Button>
    </>
  );

  const confirmFooter = (
    <>
      <Button type="button" variant="ghost" onClick={() => setStep("choose")} disabled={isTexting}>
        {t("hostStand.text.back")}
      </Button>
      <Button
        type="button"
        variant="primary"
        onClick={() => void handleSendText()}
        isLoading={isTexting}
        loadingText={t("hostStand.text.sending")}
      >
        {t("hostStand.text.send")}
      </Button>
    </>
  );

  return (
    <Dialog
      open
      onClose={handleClose}
      title={t("hostStand.seat.title", {
        name,
        size: entry.partySize,
        table: table.tableNumber || table.name,
      })}
      footer={step === "confirm" ? confirmFooter : chooseFooter}
    >
      {isStale && (
        <Text role="status" color="secondary">
          {t("hostStand.seat.stale")}
        </Text>
      )}
      {reservation && (
        <Stack gap="sm">
          {reservation.guestId && <GuestAllergies guestId={reservation.guestId} />}
          <BookingWishes reservation={reservation} />
          <SpecialRequestsTicket notes={reservation.notes} />
        </Stack>
      )}
      {step === "confirm" && <Text>{t("hostStand.text.confirm", { name })}</Text>}
      {canOfferText && !phoneOk && step === "choose" && (
        <Text id={noPhoneId} color="secondary">
          {t("hostStand.text.noPhone", { name })}
        </Text>
      )}
      {notice === "already-texted" && (
        <Text color="secondary">{t("hostStand.text.alreadyTexted")}</Text>
      )}
      {notice === "gone" && <Text color="secondary">{t("hostStand.text.gone", { name })}</Text>}
      {notice !== null && typeof notice === "object" && (
        <Text color="secondary">{t("hostStand.text.failed", { name, detail: notice.failed })}</Text>
      )}
    </Dialog>
  );
}
