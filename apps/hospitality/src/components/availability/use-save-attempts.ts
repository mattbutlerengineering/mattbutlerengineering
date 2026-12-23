import { useState } from "react";
import { mayHaveSaved, type Refusal } from "./step-two-refusal.js";
import { useDraftGuard } from "./use-draft-guard.js";

/** A save that was sent: its key, its rule ids, the dates they close and, as text, its outcomes. */
export interface TriedAttempt {
  readonly key: string;
  readonly ruleIds: readonly string[];
  readonly dates: readonly string[];
  readonly summary: string;
}

const newAttempt = (ruleId: string = crypto.randomUUID()) => ({
  ruleId,
  idempotencyKey: crypto.randomUUID(),
});

export interface SaveAttemptsOptions {
  /** The first attempt's rule id, when the rule already has one (a Tonight close-early). */
  readonly firstRuleId?: string;
  /** Reloads the config: leaving after a save leaves the calendar stale otherwise. */
  readonly reload: () => void;
  readonly onLeave: () => void;
}

/**
 * The attempts of one save that decides on bookings (Close, Pause, Tonight).
 */
export function useSaveAttempts(
  existingRules: readonly { readonly id: string }[],
  options: SaveAttemptsOptions
) {
  const { firstRuleId, reload, onLeave } = options;
  const [attempt, setAttempt] = useState(() => newAttempt(firstRuleId));
  const [tried, setTried] = useState<readonly TriedAttempt[]>([]);
  const [failedSave, setFailedSave] = useState(false);
  const [maybeSaved, setMaybeSaved] = useState(false);
  const earlier = tried.find((a) => existingRules.some((r) => a.ruleIds.includes(r.id)));

  const finish = () => {
    if (tried.length > 0) reload();
    onLeave();
  };
  // Words its own question (LeaveSaveDialog), so `guard.element` is not rendered.
  const guard = useDraftGuard<null>({ onMove: () => finish() });

  const restart = (ruleId?: string) => {
    setAttempt(newAttempt(ruleId));
    setFailedSave(false);
  };

  return {
    ...attempt,
    tried,
    earlier,
    /** Some attempt got no definite answer. Later refusals do not settle it. */
    maybeSaved,
    restart,
    finish,
    setDirty: guard.setDirty,
    /** A choice or field moved from `before` to `after`: after a failure, that is a new attempt. */
    edited: (before: unknown, after: unknown) => {
      if (failedSave && JSON.stringify(before) !== JSON.stringify(after)) restart();
    },
    /**
     * Call before sending. One rule id can be sent more than once (a refused send keeps it, and
     * the Manager may then choose differently), and the send that commits is the last one.
     */
    record: (
      summary: string,
      ruleIds: readonly string[] = [attempt.ruleId],
      dates: readonly string[] = []
    ) => {
      const sent = { key: attempt.idempotencyKey, ruleIds, dates, summary };
      setTried((all) => [...all.filter((a) => a.key !== sent.key), sent]);
    },
    /** The save was refused, or lost: a changed request is now a new attempt, and leaving asks. */
    failed: (refusal: Refusal) => {
      setFailedSave(true);
      if (mayHaveSaved(refusal)) setMaybeSaved(true);
      guard.setDirty(true);
    },
    /** Escape during a save would close the dialog while the save still commits. */
    leave: (busy = false) => {
      if (busy) return;
      // Nothing to discard once it is saved: the question would be false.
      if (earlier) finish();
      else guard.request(null);
    },
    asking: guard.asking,
    confirmLeave: guard.discard,
    keepEditing: guard.keepEditing,
  };
}

export type SaveAttempts = ReturnType<typeof useSaveAttempts>;
