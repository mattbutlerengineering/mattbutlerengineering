import type { TFunction } from "i18next";

/** Closed dates with something to read for each: the venue's words, or ours in the guest's language. */
export function closureMessages(
  closures: Readonly<Record<string, string | null>>,
  t: TFunction
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(closures).map(([date, message]) => [
      date,
      message ?? t("bookingWidget.timeSlot.closedDefault"),
    ])
  );
}
