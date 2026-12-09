/**
 * What each confirmed action did, kept across requests (#11494): a confirm request that
 * throws re-arms the card, and Confirm resends the same action while the first write may
 * still be running. A resend is answered with the first attempt's outcome, never a second
 * write. Attempts that wrote nothing are forgotten, so those run again.
 *
 * Kept in memory for writes running in this process, and in the store (#11508) so a restart
 * or deploy does not forget: a resend after one finds the record there. A record still
 * "running" then belongs to a process that is gone, so its write may have landed.
 */

import { resultReportsFailure, resultReportsUnsureSave, savedOfResult } from "./gen-runner.js";
import { NOT_EXECUTED, unsureFailure } from "./gen-tool-support.js";

const RETENTION_MS = 24 * 60 * 60 * 1000;

const THREW = unsureFailure({
  error:
    "Couldn't confirm the change was saved. It was already sent once, so check the current state before trying again.",
});

const EDITED = unsureFailure({
  error:
    "Couldn't confirm the change was saved as edited. It was already confirmed with other details, so nothing new was sent. Check the current state before trying again.",
});

const WONT_RESEND = "This card won't send it again. To retry, ask for the change again.";

/** `failure` for a card whose action is on record, so Confirm can never send it. */
function wontResend(failure: unknown): object {
  const { error, ...rest } = failure as { readonly error: string };
  if (error.endsWith(WONT_RESEND)) return { ...(failure as object), wontResend: true };
  return { ...rest, error: `${error} ${WONT_RESEND}`, wontResend: true };
}

/** Runs a confirmed write, or answers with what the same action already did. */
export type RunOnce = (input: unknown, execute: () => Promise<unknown>) => Promise<unknown>;

/** One action's durable record. */
export interface StoredRun {
  readonly input: string;
  /** The write has returned or thrown. */
  readonly settled: boolean;
  readonly outcome: unknown;
}

/** Durable record of confirmed writes, shared by every process and surviving restarts. */
export interface ConfirmedRunStore {
  /** Records the action as running, or returns the record already there. Atomic per key. */
  readonly claim: (
    key: string,
    input: string
  ) => Promise<{ readonly claimed: true } | { readonly claimed: false; readonly run: StoredRun }>;
  readonly finish: (key: string, outcome: unknown) => Promise<void>;
  /** Forgets the action, so it can run again. */
  readonly release: (key: string) => Promise<void>;
}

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

/** What a record left by an earlier process answers: its outcome, never a new write. */
function replayStored(stored: StoredRun, fingerprint: string): unknown {
  if (stored.input !== fingerprint) return wontResend(EDITED);
  const earlier = stored.settled ? stored.outcome : THREW;
  return resultReportsFailure(earlier) && !wroteNothing(earlier) ? wontResend(earlier) : earlier;
}

export function createConfirmedRuns(retentionMs = RETENTION_MS, store?: ConfirmedRunStore) {
  const runs = new Map<string, Run>();

  function prune(now: number): void {
    for (const [key, run] of runs) {
      if (now - run.at > retentionMs) runs.delete(key);
    }
  }

  /** Claims the action in the store, then writes; or replays the record found there. */
  async function claimAndRun(
    store: ConfirmedRunStore,
    key: string,
    fingerprint: string,
    execute: () => Promise<unknown>
  ): Promise<{ readonly replay: boolean; readonly result: unknown }> {
    const claim = await store.claim(key, fingerprint);
    if (!claim.claimed) return { replay: true, result: replayStored(claim.run, fingerprint) };
    try {
      const result = await execute();
      // A failed store write leaves the record "running", which only ever answers
      // "couldn't confirm": it must not hide a result the write already produced.
      await (wroteNothing(result) ? store.release(key) : store.finish(key, result)).catch(
        () => undefined
      );
      return { replay: false, result };
    } catch (error) {
      await store.finish(key, THREW).catch(() => undefined);
      throw error;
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
      const attempt = store ? claimAndRun(store, key, fingerprint, execute) : undefined;
      const outcome = attempt ? attempt.then((done) => done.result) : execute();
      const run = { at, input: fingerprint, outcome, settled: false };
      runs.set(key, run);
      const result = await outcome.finally(() => runs.set(key, { ...run, settled: true }));
      // A replayed record lives in the store only; a write that wrote nothing is forgotten.
      if (wroteNothing(result) || (attempt && (await attempt).replay)) runs.delete(key);
      return result;
    };
}
