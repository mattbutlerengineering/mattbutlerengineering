import type { Reservation } from "@mbe/types";
import { Badge } from "@mattbutlerengineering/rialto";
import { useTranslation } from "react-i18next";
import { ordinalVisitLabel, thisVisitNumber } from "../../i18n/ordinal-visit.js";

/** "3rd visit" on an open booking of a returning guest; nothing otherwise. */
export function VisitBadge({ reservation }: { reservation: Reservation }) {
  const { t, i18n } = useTranslation();
  const visitNumber = thisVisitNumber(reservation.guest, reservation.status);
  if (visitNumber === null) return null;
  return (
    <Badge variant="accent" size="sm">
      {ordinalVisitLabel(t, i18n.language, visitNumber)}
    </Badge>
  );
}
