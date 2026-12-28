import { useTranslation } from "react-i18next";
import { Tag } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useNow } from "../../hooks/useNow.js";
import { serviceClock } from "../../utils/current-service-date.js";
import { shownOnlinePause, isPauseInForce } from "./close-draft.js";
import { pauseEnd, pauseEndText } from "./pause-end.js";

/** App-header pill while online booking is paused; renders nothing otherwise or on a failed read. */
export function OnlinePausedPill() {
  const { t } = useTranslation();
  const { selectedVenueId, selectedVenue } = useVenue();
  const format = useVenueFormat();
  const timeZone = selectedVenue?.ianaTimezone ?? "";
  const now = useNow();
  const config = useAvailabilityConfigV2({ venueId: selectedVenueId });
  if (!config.data) return null;
  // The night still running, so tonight's pause stays shown after midnight (#14394).
  const { today, minute } = serviceClock(config.data.config, timeZone, now);
  const pause = shownOnlinePause(config.data.config, timeZone, today, minute);
  // A pause waiting for its start time: online booking is open, so the header does not say paused.
  const paused = pause && isPauseInForce(pause, config.data.config, timeZone, today, minute);
  // shownOnlinePause only returns an open-ended pause or one the Pause dialog marked, so the pill
  // can always say when it ends rather than leaving a Manager to guess.
  if (!paused || !pause) return null;
  const end = pauseEndText(pauseEnd(pause, today), t, format);
  return <Tag variant="accent">{t("availability.paused.pill", { end })}</Tag>;
}
