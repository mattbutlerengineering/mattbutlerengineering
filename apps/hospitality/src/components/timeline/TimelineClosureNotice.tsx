import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import { useAvailabilityDays } from "../../hooks/useAvailability.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { presentDay } from "../availability/day-summary.js";
import styles from "./TimelineClosureNotice.module.css";

/**
 * What the venue has closed on the night the timeline shows: a whole-day close, or the times
 * that are shut. Reads the same day summary the availability calendar does, so the two agree.
 * Renders nothing on an ordinary open day, or until the day has loaded.
 */
export function TimelineClosureNotice({
  venueId,
  date,
}: {
  readonly venueId: string | null;
  readonly date: string;
}) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const days = useAvailabilityDays({ venueId, from: date, to: date });
  const summary = days.data?.find((d) => d.serviceDate === date);
  if (!summary) return null;
  const presented = presentDay(date, summary, false, t, format);
  if (presented.bands.length === 0 && presented.tone !== "closed") return null;
  const lines =
    presented.bands.length > 0
      ? presented.bands.map((b) => ({ key: b.key, text: b.text }))
      : [{ key: "day", text: presented.label ?? "" }];
  return (
    <ul className={styles.notice} data-testid="timeline-closure-notice">
      {lines.map((line) => (
        <li key={line.key}>
          <Text as="span" variant="caption">
            {line.text}
          </Text>
        </li>
      ))}
    </ul>
  );
}
