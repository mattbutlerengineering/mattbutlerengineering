import { useTranslation } from "react-i18next";
import { Button, Dialog, Text } from "@mattbutlerengineering/rialto";
import type { Table, WaitlistEntry } from "@mbe/types";

export interface SeatDialogProps {
  /** The party being seated: a waiting entry or an arriving booking. */
  entry: Pick<WaitlistEntry, "guestName" | "partySize">;
  table: Table;
  isSeating: boolean;
  /** The live feed is down: the plan the host dropped on may be out of date. */
  isStale: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Confirm step before seating a party: after a drop, a keyboard placement, "Seat at…" or an arrival's Seat. */
export function SeatDialog({
  entry,
  table,
  isSeating,
  isStale,
  onConfirm,
  onClose,
}: SeatDialogProps) {
  const { t } = useTranslation();
  const handleClose = () => {
    if (!isSeating) onClose();
  };
  return (
    <Dialog
      open
      onClose={handleClose}
      title={t("hostStand.seat.title", {
        name: entry.guestName,
        size: entry.partySize,
        table: table.tableNumber || table.name,
      })}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={handleClose} disabled={isSeating}>
            {t("hostStand.seat.cancel")}
          </Button>
          <Button type="button" variant="primary" onClick={onConfirm} disabled={isSeating}>
            {isSeating ? t("hostStand.seat.seating") : t("hostStand.seat.confirm")}
          </Button>
        </>
      }
    >
      {isStale && (
        <Text role="status" color="secondary">
          {t("hostStand.seat.stale")}
        </Text>
      )}
    </Dialog>
  );
}
