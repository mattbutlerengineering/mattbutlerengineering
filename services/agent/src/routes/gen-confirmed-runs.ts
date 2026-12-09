/**
 * What each confirmed action did, kept across requests (#11494): a confirm request that
 * throws re-arms the card, and Confirm resends the same action while the first write may
 * still be running. A resend is answered with the first attempt's outcome, never a second
 * write. Attempts that wrote nothing are forgotten, so those run again.
 *
 * In memory, like webhook-delivery-dedup: the service runs one instance. A restart
 * forgets, so a resend across a restart can still write twice.
 */

import { resultReportsFailure, resultReportsUnsureSave, savedOfResult } from "./gen-runner.js";
import { NOT_EXECUTED } from "./gen-tool-support.js";

const RETENTION_MS = 24 * 60 * 60 * 1000;

const THREW = {
  error:
    "Couldn't confirm the change was saved. It was already sent once, so check the current state before trying again.",
} as const;

const EDITED = {
  error:
    "Couldn't confirm the change was saved as edited. It was already confirmed with other details, so nothing new was sent. Check the current state before trying again.",
} as const;

const WONT_RESEND = "This card won't send it again. To retry, ask for the change again.";

/** `failure` for a card whose action is on record, so Confirm can never send it. */
function wontResend(failure: unknown): object {
  const { error, ...rest } = failure as { readonly error: string };
  return { ...rest, error: `${error} ${WONT_RESEND}`, wontResend: true };
}

/** Runs a confirmed write, or answers with what the same action already did. */
export type RunOnce = (input: unknown, execute: () => Promise<unknown>) => Promise<unknown>;

interface Run {
  readonly at: number;
  readonly input: string;
  readonly outcome: Promise<unknown>;
  /** The write has returned or thrown; if still on record, it stays there. */
  readonly settled: boolean;
}

/** True only when the result shows no write landed or may have landed. */
function wroteNothing(result: unknown): boolean {
  if (typeof result === "object" && result !== null && NOT_EXECUTED in result) return true;
  return (
    resultReportsFailure(result) &&
    !resultReportsUnsureSave(result) &&
    savedOfResult(result) === undefined
  );
}

export function createConfirmedRuns(retentionMs = RETENTION_MS) {
  const runs = new Map<string, Run>();

  function prune(now: number): void {
    for (const [key, run] of runs) {
      if (now - run.at > retentionMs) runs.delete(key);
    }
  }

  /** `key` names one proposal of one user at one venue. */
  return (key: string): RunOnce =>
    async (input, execute) => {
      const at = Date.now();
      prune(at);
      const fingerprint = JSON.stringify(input);
      const prior = runs.get(key);
      if (prior) {
        if (prior.input !== fingerprint) return prior.settled ? wontResend(EDITED) : EDITED;
        const earlier = await prior.outcome.catch(() => THREW);
        return resultReportsFailure(earlier) && !wroteNothing(earlier)
          ? wontResend(earlier)
          : earlier;
      }
      // Recorded before the first await, so a resend finds a write still running.
      const outcome = execute();
      const run = { at, input: fingerprint, outcome, settled: false };
      runs.set(key, run);
      const result = await outcome.finally(() => runs.set(key, { ...run, settled: true }));
      if (wroteNothing(result)) runs.delete(key);
      return result;
    };
}
