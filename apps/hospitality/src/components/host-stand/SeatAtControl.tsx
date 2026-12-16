import { useTranslation } from "react-i18next";
import { Select } from "@mattbutlerengineering/rialto";
import type { Table, WaitlistEntry } from "@mbe/types";
import { tablesThatFit } from "../../utils/seating.js";

export interface SeatAtControlProps {
  entry: WaitlistEntry;
  /** The active plan's tables; only those that fit the party are listed. */
  tables: readonly Table[];
  onChoose: (entry: WaitlistEntry, table: Table) => void;
}

/**
 * "Seat at…" for one waiting party: the keyboard, switch and screen-reader route to the same
 * confirm step a drop opens. Lists the tables that fit, smallest first; with none it is disabled
 * and says why instead of opening an empty list.
 */
export function SeatAtControl({ entry, tables, onChoose }: SeatAtControlProps) {
  const { t } = useTranslation();
  const fits = tablesThatFit(tables, entry.partySize);
  const noFit = t("hostStand.seat.noTableFits", { size: entry.partySize });

  return (
    <Select
      aria-label={
        fits.length === 0
          ? noFit
          : t("hostStand.seatAt.aria", { name: entry.guestName, size: entry.partySize })
      }
      placeholder={t("hostStand.seatAt.placeholder")}
      value=""
      disabled={fits.length === 0}
      disabledReason={fits.length === 0 ? noFit : undefined}
      options={fits.map((table) => ({
        value: table.id,
        label: t("hostStand.seatAt.option", {
          table: table.tableNumber || table.name,
          capacity: table.capacity,
        }),
      }))}
      onChange={(id) => {
        const table = fits.find((candidate) => candidate.id === id);
        if (table) onChoose(entry, table);
      }}
    />
  );
}
