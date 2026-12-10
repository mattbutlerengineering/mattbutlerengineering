import {
  NOT_EXECUTED,
  notExecuted,
  refusalOf,
  saveUnsure,
  writeFailure,
  type SavedSteps,
} from "./gen-tool-support.js";

/**
 * One helper that runs a write tool's reads and writes and types what happened
 * (#11647), so no tool tracks `unsure` or wraps its early returns by hand. Tool
 * families move here one at a time (#11326).
 */

const WRITE_OUTCOMES = ["saved", "refused", "not-executed", "unsure"] as const;

/**
 * - `saved`: the write went through.
 * - `refused`: the server answered no; `saved` on the result names any earlier step that landed.
 * - `not-executed`: no write was sent.
 * - `unsure`: the change may have gone through.
 */
export type WriteOutcome = (typeof WRITE_OUTCOMES)[number];

/** The typed outcome a result carries; undefined for a family not yet migrated. */
export function outcomeOfResult(output: unknown): WriteOutcome | undefined {
  const outcome = (output as { outcome?: unknown } | null | undefined)?.outcome;
  return WRITE_OUTCOMES.find((known) => known === outcome);
}

export interface WriteSteps {
  /** Call before the first write request leaves; `read` names what shows the real state. */
  readonly sending: (read: string) => void;
  /** Records what the earlier writes of a multi-write tool have saved so far. */
  readonly saved: (summary: string, steps: SavedSteps) => void;
}

/** A tool's own failure result, where `writeFailure`'s wording is not the one it uses. */
export interface DescribedFailure {
  readonly error: string;
  readonly unsure?: true;
}

export interface WriteSpec {
  /** What the tool is doing, as a verb phrase: "seat the party". */
  readonly action: string;
  readonly onError: (err: unknown, sent: boolean) => void;
  /**
   * The tool's own wording for a write that threw once sent, replacing `writeFailure`'s.
   * Return it from here, not from `write`: a returned result is typed `saved`.
   */
  readonly describeSent?: (err: unknown) => DescribedFailure;
  /** The same, for a failure before any write was sent. */
  readonly describeUnsent?: (err: unknown) => DescribedFailure;
}

/**
 * Runs `write`. A result it returns without having called `sending` is
 * `not-executed` (`unsure` if it says so itself, as a closure read that never
 * answered does). After `sending` it is `saved`, or `refused` when it carries
 * `notExecuted`: the server answered that nothing was written. A thrown error
 * becomes the model-facing failure.
 */
export async function runWrite<T extends object>(
  { action, onError, describeSent, describeUnsent }: WriteSpec,
  write: (steps: WriteSteps) => Promise<T>
) {
  let unsure: string | undefined;
  let sent = false;
  let saved: string | undefined;
  let savedSteps: SavedSteps | undefined;
  const steps: WriteSteps = {
    sending: (read) => {
      sent = true;
      unsure = saveUnsure(read);
    },
    saved: (summary, done) => {
      saved = summary;
      savedSteps = done;
    },
  };
  try {
    const result = await write(steps);
    if (sent) {
      const outcome: WriteOutcome = NOT_EXECUTED in result ? "refused" : "saved";
      return { ...result, outcome };
    }
    const outcome: WriteOutcome = saysUnsure(result) ? "unsure" : "not-executed";
    return notExecuted({ ...result, outcome });
  } catch (err) {
    onError(err, sent);
    if (sent && describeSent) {
      const outcome: WriteOutcome = refusalOf(err) ? "refused" : "unsure";
      return { ...describeSent(err), outcome };
    }
    if (!sent && describeUnsent) {
      const described = describeUnsent(err);
      const outcome: WriteOutcome = saysUnsure(described)
        ? "unsure"
        : refusalOf(err)
          ? "refused"
          : "not-executed";
      return notExecuted({ ...described, outcome });
    }
    const failure = writeFailure(err, { action, unsure, saved, savedSteps });
    return { ...failure, outcome: failedOutcome(failure) };
  }
}

const saysUnsure = (result: object): boolean => (result as { unsure?: unknown }).unsure === true;

/** A failure that is neither unsure nor a refusal left before any write was sent. */
function failedOutcome(failure: ReturnType<typeof writeFailure>): WriteOutcome {
  if ("unsure" in failure && failure.unsure) return "unsure";
  return "refused" in failure && failure.refused ? "refused" : "not-executed";
}
