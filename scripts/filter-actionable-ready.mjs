#!/usr/bin/env node

/**
 * filter-actionable-ready.mjs — mechanically flag `ready` issues that are
 * not actually claimable, so the implement-queue `compose` hook can skip
 * (and report) them instead of Phase 1 (`promote`) re-deriving this by hand
 * every cycle (#10758).
 *
 * A `ready` issue is non-actionable when it carries `tracking` or
 * `deferred`, or when its body states a precondition that has not been met
 * yet ("Not started; needs the Owner's go before it is labelled `ready`").
 *
 * Usage:
 *   node scripts/filter-actionable-ready.mjs check
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const NON_ACTIONABLE_LABELS = ["tracking", "deferred"];

/** "Not started; needs the Owner's go ..." / "needs the Owner's go ..." */
const PRECONDITION_RE = /not started[,;:]?\s*needs|needs the owner'?s go/i;

/** True if `issue` carries `labelName` (supports `["x"]` or `[{name:"x"}]`). */
function hasLabel(issue, labelName) {
  const labels = issue?.labels ?? [];
  return labels.some((label) => (typeof label === "string" ? label : label?.name) === labelName);
}

/**
 * Pure: the reason a `ready` issue is not actually claimable, or `null`
 * when it is.
 *
 * @param {{ labels?: unknown, body?: unknown }} issue
 * @returns {string | null}
 */
export function nonActionableReason(issue) {
  for (const labelName of NON_ACTIONABLE_LABELS) {
    if (hasLabel(issue, labelName)) return `carries '${labelName}' label`;
  }
  if (typeof issue?.body === "string" && PRECONDITION_RE.test(issue.body)) {
    return "body states an unmet precondition";
  }
  return null;
}

/**
 * Pure: splits `ready` candidates into the ones `compose` may claim and the
 * ones it should skip, each skip paired with why.
 *
 * @param {object[]} issues
 * @returns {{ actionable: object[], skipped: Array<{ issue: object, reason: string }> }}
 */
export function filterActionableReady(issues) {
  const actionable = [];
  const skipped = [];
  for (const issue of issues ?? []) {
    const reason = nonActionableReason(issue);
    if (reason) skipped.push({ issue, reason });
    else actionable.push(issue);
  }
  return { actionable, skipped };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function listReadyIssues() {
  const raw = execFileSync(
    "gh",
    [
      "api",
      "repos/mattbutlerengineering/mattbutlerengineering/issues",
      "-X",
      "GET",
      "-f",
      "labels=ready",
      "-f",
      "state=open",
      "-f",
      "per_page=100",
    ],
    { encoding: "utf8" }
  );
  return JSON.parse(raw);
}

function runCheck() {
  const { actionable, skipped } = filterActionableReady(listReadyIssues());
  const lines = [
    `actionable: ${actionable.map((issue) => `#${issue.number}`).join(", ") || "none"}`,
    ...skipped.map(({ issue, reason }) => `skip #${issue.number} (${reason}): ${issue.title}`),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === "check") runCheck();
  else {
    console.error("Usage: node scripts/filter-actionable-ready.mjs check");
    process.exit(1);
  }
}
