/**
 * Paths that instruct agents or decide whether a PR is reviewed or merged. A
 * change to one waits for the Owner (docs/routines/fix-protocol.md, "Hold these
 * for the Owner"): a reviewer must never be the only check on its own rules.
 */
import { GATE_PATH_MATCHERS } from "../fast-path-decision.mjs";

const GUARDRAIL_PREFIXES = [".github/", ".claude/", "docs/routines/"];
export const GUARDRAIL_FILES = new Set([
  "CLAUDE.md",
  "AGENTS.md",
  "scripts/reviewed-merge.mjs",
  "scripts/merge-guard.mjs",
  "scripts/parallel-pr-review.mjs",
  "scripts/fast-path-decision.mjs",
  "scripts/merge-queue-eligibility.mjs",
  "scripts/issue-author-trust.mjs",
  "scripts/pr-branch-trust.mjs",
  "scripts/lib/merge-review-evidence.mjs",
  "scripts/lib/guardrail-paths.mjs",
  "packages/agent-core/src/pr-risk-classifier.ts",
]);

/** True when a file touches a human-gated architecture, workflow, hook, or merge-policy path. */
export function isGuardrailPath(file) {
  if (GATE_PATH_MATCHERS.some((g) => g.matches(file))) return true;
  if (GUARDRAIL_FILES.has(file)) return true;
  return GUARDRAIL_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/**
 * Every path a pull request touches, from the REST files list; null when the
 * list is incomplete, so a merge decision never rests on part of the change.
 */
export function changedPaths(files, changedCount) {
  if (files.length !== changedCount) return null;
  return files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
}
