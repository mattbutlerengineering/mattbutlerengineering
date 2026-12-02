import { EmptyState } from "@mattbutlerengineering/rialto";

export interface NoVenueStateProps {
  /** Already-translated sentence naming what the page shows once a venue is chosen. */
  message: string;
}

/** The one "no venue chosen" state every dashboard page shows (ADR-049). */
export function NoVenueState({ message }: NoVenueStateProps) {
  return (
    <div role="status" aria-live="polite">
      <EmptyState description={message} />
    </div>
  );
}
