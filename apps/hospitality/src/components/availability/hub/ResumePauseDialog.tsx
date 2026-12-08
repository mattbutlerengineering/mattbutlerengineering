import { useEffect } from "react";
import type { AvailabilityConfigState } from "@mbe/types";
import { useClosureActions } from "../closure-actions.js";
import type { SpecialDateRule } from "../special-dates.js";

export interface ResumePauseDialogProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  /** The pause, as the config holds it. */
  readonly rule: SpecialDateRule;
  readonly today: string;
  readonly onClose: () => void;
}

/**
 * Resume online booking, asked once, from the hub's row 4. It is the Reopen dialog the Closures
 * page uses, so guests the pause cancelled can be told in the same words.
 */
export function ResumePauseDialog({
  venueId,
  state,
  rule,
  today,
  onClose,
}: ResumePauseDialogProps) {
  const { open, dialogs } = useClosureActions({ venueId, state, today });
  // Mounted means asked: open once, on the pause as it was read.
  useEffect(() => {
    open("reopen", rule, { onClose });
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, []);
  return dialogs;
}
