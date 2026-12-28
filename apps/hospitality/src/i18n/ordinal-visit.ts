import type { ReservationStatus } from "@mbe/types";
import type { TFunction } from "i18next";

type OrdinalCategory = "one" | "two" | "few" | "other";

function ordinalCategory(language: string, n: number): OrdinalCategory {
  const category = new Intl.PluralRules(language, { type: "ordinal" }).select(n);
  return category === "one" || category === "two" || category === "few" ? category : "other";
}

/** "2nd visit" in en, "2.ª visita" in es-MX, "2e visite" in fr-CA — the locale's own ordinal rule. */
export function ordinalVisitLabel(t: TFunction, language: string, n: number): string {
  return t(`reservations.visitOrdinal.${ordinalCategory(language, n)}`, { count: n });
}

/**
 * Which visit an open booking is: `visitCount` holds the guest's finished visits, so this one comes
 * on top (#14515). Null on a first visit, and on a closed booking, whose number the count has passed.
 */
export function thisVisitNumber(
  guest: { visitCount: number } | null | undefined,
  status: ReservationStatus
): number | null {
  const open = status === "PENDING" || status === "CONFIRMED";
  return open && guest && guest.visitCount > 0 ? guest.visitCount + 1 : null;
}
