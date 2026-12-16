import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "@mattbutlerengineering/rialto";
import type { Table, WaitlistEntry } from "@mbe/types";
import { tablesThatFit } from "../../utils/seating.js";

export interface SeatAtControlProps {
  entry: WaitlistEntry;
  /** The active plan's tables; only those that fit the party are offered. */
  tables: readonly Table[];
  /** A table was chosen: the page opens the same SeatDialog a drop does. */
  onChoose: (entry: WaitlistEntry, table: Table) => void;
}

/** The "Seat at..." menu on a waiting row: the keyboard, switch and touch way to seat a party. */
export function SeatAtControl({ entry, tables, onChoose }: SeatAtControlProps) {
  const { t } = useTranslation();
  const fits = useMemo(() => tablesThatFit(tables, entry.partySize), [tables, entry.partySize]);
  const label = t("hostStand.seatAt.label", { name: entry.guestName });

  if (fits.length === 0) {
    const reason = t("hostStand.seat.noTableFits", { size: entry.partySize });
    return <Select aria-label={label} options={[]} disabled disabledReason={reason} />;
  }

  return (
    <Select
      aria-label={label}
      placeholder={t("hostStand.seatAt.placeholder")}
      // Uncontrolled on purpose: the choice opens a dialog, and the control returns to "Seat at…".
      value=""
      options={fits.map((table) => ({
        value: table.id,
        label: t("hostStand.seatAt.option", {
          name: table.tableNumber || table.name,
          capacity: table.capacity,
        }),
      }))}
      onChange={(tableId) => {
        const chosen = fits.find((table) => table.id === tableId);
        if (chosen) onChoose(entry, chosen);
      }}
    />
  );
}
