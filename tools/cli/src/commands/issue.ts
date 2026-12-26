import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import {
  createGhClient,
  markInProgress,
  markHasPr,
  markFailed,
  markSkip,
  markReady,
} from "@mbe/gh-client";
import type { GhClient, LabelTransition } from "@mbe/gh-client";

// ── Types ────────────────────────────────────────────────────────────────

type TransitionState = "ready" | "in-progress" | "has-pr" | "agent-failed" | "agent-skip";

/**
 * Maps the CLI's `--to` string onto the label-machine transition function
 * that owns the add/remove label set for that edge. Edge rules live entirely
 * in @mbe/gh-client's label-machine — this map is the only translation layer.
 */
const TRANSITIONS: Record<TransitionState, (issueNumber: number) => LabelTransition> = {
  ready: markReady,
  "in-progress": markInProgress,
  "has-pr": markHasPr,
  "agent-failed": markFailed,
  "agent-skip": markSkip,
};

export const VALID_TRANSITION_STATES = Object.keys(TRANSITIONS) as TransitionState[];

export function isValidTransitionState(value: string): value is TransitionState {
  return (VALID_TRANSITION_STATES as string[]).includes(value);
}

/** The states that hand an issue to an agent. */
const WORK_STATES: readonly TransitionState[] = ["ready", "in-progress"];

const TRUST_SCRIPT = fileURLToPath(
  new URL("../../../../scripts/issue-author-trust.mjs", import.meta.url)
);

type ExecScript = (file: string, args: string[], options: { encoding: "utf8" }) => unknown;

/**
 * Throws unless scripts/issue-author-trust.mjs clears the issue (#14076).
 * Any failure to run it counts as a refusal.
 */
export function assertAuthorCleared(issueNumber: number, exec: ExecScript = execFileSync): void {
  try {
    exec(process.execPath, [TRUST_SCRIPT, "check", String(issueNumber)], { encoding: "utf8" });
  } catch (err) {
    const { stdout, message } = err as { stdout?: string; message: string };
    throw new Error(stdout?.trim() || message, { cause: err });
  }
}

/** {@link transitionIssue}, refusing to queue or claim an issue the gate holds. */
export function transitionIfCleared(
  issueNumber: number,
  toState: TransitionState,
  client: GhClient,
  assertCleared: (issueNumber: number) => void = assertAuthorCleared
): void {
  if (WORK_STATES.includes(toState)) assertCleared(issueNumber);
  transitionIssue(issueNumber, toState, client);
}

/** Applies the label-machine transition for `toState` on `issueNumber`. */
export function transitionIssue(
  issueNumber: number,
  toState: TransitionState,
  client: GhClient
): void {
  client.label.apply(TRANSITIONS[toState](issueNumber));
}

// ── Command ──────────────────────────────────────────────────────────────

export const issueCommand = new Command("issue").description("GitHub issue coordination commands");

issueCommand
  .command("transition <number>")
  .description(
    "Apply a label-machine state transition to a GitHub issue (wraps @mbe/gh-client's label-machine)"
  )
  .requiredOption("--to <state>", `Target state (${VALID_TRANSITION_STATES.join("|")})`)
  .action((numberArg: string, options: { to: string }) => {
    const issueNumber = Number(numberArg);
    if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
      console.error(`issue transition: invalid issue number "${numberArg}"`);
      process.exitCode = 1;
      return;
    }

    if (!isValidTransitionState(options.to)) {
      console.error(
        `issue transition: unknown state "${options.to}" (expected one of: ${VALID_TRANSITION_STATES.join(", ")})`
      );
      process.exitCode = 1;
      return;
    }

    try {
      transitionIfCleared(issueNumber, options.to, createGhClient());
      console.log(`issue transition: #${issueNumber} → ${options.to}`);
    } catch (err) {
      console.error(
        `issue transition: failed to update #${issueNumber}: ${(err as Error).message}`
      );
      process.exitCode = 1;
    }
  });
