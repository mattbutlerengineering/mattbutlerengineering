import { useTranslation } from "react-i18next";
import { EmptyState } from "@mattbutlerengineering/rialto";

export interface NoVenueStateProps {
  /** Already-translated sentence naming what the page shows once a venue is chosen. */
  message: string;
}

/** The one "no venue chosen" state every dashboard page shows (ADR-049). */
export function NoVenueState({ message }: NoVenueStateProps) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-live="polite">
      <EmptyState illustration="no-venue" heading={t("noVenue.heading")} description={message} />
    </div>
  );
}
