/**
 * Guard for a reply that leaves staff with nothing to click (#11178): the model says
 * "please confirm or cancel" but no write was proposed, because its call was dropped as
 * schema-invalid or never made. A valid write call (even one a later step retried into)
 * always shows a card or confirm bar, so only a run with none can dead-end.
 */

/** Replaces the dead-end reply's promise with the truth, so staff retry instead of waiting. */
export const NOTHING_PROPOSED_NOTICE =
  "Nothing was proposed, so there is nothing to confirm yet. Please ask again.";

/** A reply that points at both buttons: "confirm or cancel", "confirmar o cancelar", "confirmer ou annuler". */
const ASKS_TO_CONFIRM =
  /\b(confirm|confirmar|confirmer)\b[\s\S]{0,40}\b(cancel|cancelar|annuler)\b/i;

export interface DeadEndConfirmGuard {
  /** A write tool call arrived; `invalid` means the SDK found its input schema-invalid. */
  readonly writeCall: (invalid: boolean) => void;
  readonly text: (content: string) => void;
  /** True when the run ended asking for a confirmation that has nothing behind it. */
  readonly deadEnded: () => boolean;
}

export function createDeadEndConfirmGuard(): DeadEndConfirmGuard {
  let validWrite = false;
  let droppedInvalidWrite = false;
  let askedToConfirm = false;
  let text = "";
  return {
    writeCall: (invalid) => {
      if (invalid) droppedInvalidWrite = true;
      else validWrite = true;
    },
    text: (content) => {
      text += content;
      askedToConfirm = ASKS_TO_CONFIRM.test(text);
    },
    deadEnded: () => !validWrite && (droppedInvalidWrite || askedToConfirm),
  };
}
