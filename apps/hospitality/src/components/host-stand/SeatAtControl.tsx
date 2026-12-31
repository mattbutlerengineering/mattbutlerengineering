import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "@mattbutlerengineering/rialto";
import type { Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { placesThatFit, type SeatingPlace } from "../../utils/seating.js";

export interface SeatAtControlProps {
  entry: WaitlistEntry;
  /** The active plan's tables; only those that fit the party, alone or joined, are offered. */
  tables: readonly Table[];
  combinations?: readonly TableCombination[];
  /** A table or join was chosen: the page opens the same SeatDialog a drop does. */
  onChoose: (entry: WaitlistEntry, place: SeatingPlace) => void;
}

const NO_COMBINATIONS: readonly TableCombination[] = [];

/** The "Seat at..." menu on a waiting row: the keyboard, switch and touch way to seat a party. */
export function SeatAtControl({
  entry,
  tables,
  combinations = NO_COMBINATIONS,
  onChoose,
}: SeatAtControlProps) {
  const { t } = useTranslation();
  const fits = useMemo(
    () => placesThatFit(tables, combinations, entry.partySize),
    [tables, combinations, entry.partySize]
  );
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
      options={fits.map((place) => ({
        value: place.id,
        label: t("hostStand.seatAt.option", {
          name: place.tableNumber || place.name,
          capacity: place.seats,
        }),
      }))}
      onChange={(placeId) => {
        const chosen = fits.find((place) => place.id === placeId);
        if (chosen) onChoose(entry, chosen);
      }}
    />
  );
}
