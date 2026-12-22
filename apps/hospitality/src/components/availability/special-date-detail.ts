import type { TFunction } from "i18next";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { minuteText } from "./closure-band.js";
import { closureKindOf, isOnlinePauseBlock } from "./rule-subjects.js";

/** "11:00 AM – 3:00 PM, 5:00 PM – 10:00 PM": one range per service. */
export function hoursRange(
  exception: DateException,
  format: VenueFormat,
  t: TFunction
): string | null {
  if (exception.kind !== "different_hours" || !exception.services?.services.length) return null;
  return [...exception.services.services]
    .sort((a, b) => a.opensAt - b.opensAt)
    .map((s) =>
      t("availabilitySpecial.hoursRange", {
        from: minuteText(s.opensAt, t, format),
        to: minuteText(s.closesAt, t, format),
      })
    )
    .join(", ");
}

/**
 * "Closing early · 10:00 PM", "Patio closed · Closing early · 9:00 PM", or "Online booking paused ·
 * From 6:00 PM".
 */
export function closureDetail(
  block: AvailabilityBlock,
  format: VenueFormat,
  t: TFunction,
  sectionNames?: ReadonlyMap<string, string>
): string {
  const closes = closureKindOf(block, sectionNames);
  const pause = isOnlinePauseBlock(block) || closes.kind === "booking";
  const what = isOnlinePauseBlock(block)
    ? t("availability.paused.banner")
    : closes.kind === "booking"
      ? t("availabilitySpecial.kind.bookingPaused", {
          channels: closes.channels
            .map((c) => t(`availability.close.what.channel.${c}`))
            .join(", "),
        })
      : closes.kind === "section"
        ? t("availabilitySpecial.kind.sectionClosed", { section: closes.section })
        : t("availabilitySpecial.kind.closure");
  if (!block.window) return what;
  const time = minuteText(block.window.from, t, format);
  if (pause) return [what, t("availability.close.window.from", { time })].join(" · ");
  const closingEarly = t("availability.close.window.closingEarly", { time });
  return closes.kind === "section" ? [what, closingEarly].join(" · ") : closingEarly;
}
