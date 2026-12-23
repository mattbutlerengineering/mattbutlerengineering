import type { TFunction } from "i18next";
import type { AvailabilityBlock } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";

/** When a shown pause ends: with no end, with the service day, or after a later last date. */
export type PauseEnd =
  | { readonly kind: "open" }
  | { readonly kind: "tomorrow" }
  | { readonly kind: "date"; readonly date: string };

/**
 * `shownOnlinePause` only returns a block that is open-ended or marked and not past its last date,
 * so a last date of today or earlier is the night in progress: it ends tomorrow.
 */
export function pauseEnd(block: Pick<AvailabilityBlock, "endsOn">, today: string): PauseEnd {
  if (block.endsOn === null || block.endsOn === undefined) return { kind: "open" };
  return block.endsOn <= today ? { kind: "tomorrow" } : { kind: "date", date: block.endsOn };
}

/** "Until tomorrow" / "Until Fri, Nov 20" / "No end date", for the pill and banner. */
export function pauseEndText(
  end: PauseEnd,
  t: TFunction,
  format: Pick<VenueFormat, "formatCalendarDate">
): string {
  if (end.kind === "open") return t("availability.paused.noEndShort");
  if (end.kind === "tomorrow") return t("availability.paused.untilTomorrow");
  const date = format.formatCalendarDate(end.date, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return t("availability.paused.untilDate", { date });
}
