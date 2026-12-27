#!/usr/bin/env node

/**
 * filter-actionable-ready.mjs — mechanically flag `ready` issues that are
 * not actually claimable, so the implement-queue `compose` hook can skip
 * (and report) them instead of Phase 1 (`promote`) re-deriving this by hand
 * every cycle (#10758).
 *
 * A `ready` issue is non-actionable when it carries `tracking` or
 * `deferred`, when its body states an unmet precondition ("Not started;
 * needs the Owner's go before it is labelled `ready`"), or when its body
 * marks it as an undecomposed proposal needing decomposition or open
 * questions answered before any build (#12798).
 *
 * Usage:
 *   node scripts/filter-actionable-ready.mjs check
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { READY_ISSUES_GH_ARGS, readyIssuesFromRestPages } from "./check-ready-label-exclusive.mjs";
import { splitByAuthorTrust } from "./issue-author-trust.mjs";

const NON_ACTIONABLE_LABELS = ["tracking", "deferred"];

/** "... needs the Owner's go ..." (e.g. "Not started; needs the Owner's go before it is labelled `ready`"). */
const PRECONDITION_RE = /needs the owner'?s go/i;

/** Decompose prerequisite phrase on a single line (e.g. "Decompose after the open decisions are answered"). */
const DECOMPOSE_PREREQUISITE_RE = /\bdecompose\b[^\r\n]*\b(?:after|once|first)\b/i;

/** Markdown heading starting a "Done when" section (any `#` level, case-insensitive). */
const DONE_WHEN_HEADING_RE = /^(#{1,6})\s+done\s+when\b/im;

/** Matches "decompose" inside a `## Done when` section (#10620, #12798). */
const DECOMPOSE_WORD_RE = /\bdecompose\b/i;

/** Markdown heading flagging open questions that block any build (#12760, #12798). */
const OPEN_QUESTIONS_BEFORE_BUILD_RE = /^#{1,6}\s+open\s+questions\s+before\s+any\s+build\b/im;

/** True if `issue` carries `labelName` (supports `["x"]` or `[{name:"x"}]`). */
function hasLabel(issue, labelName) {
  const labels = issue?.labels ?? [];
  return labels.some((label) => (typeof label === "string" ? label : label?.name) === labelName);
}

/** True if `body` has a `Done when` markdown section that mentions `decompose`. */
function hasDoneWhenDecompose(body) {
  const match = DONE_WHEN_HEADING_RE.exec(body);
  if (!match) return false;
  const level = match[1].length;
  const lines = body.slice(match.index + match[0].length).split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (index > 0) {
      const heading = /^(#{1,6})\s+/.exec(line);
      if (heading && heading[1].length <= level) break;
    }
    if (DECOMPOSE_WORD_RE.test(line)) return true;
  }
  return false;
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
  if (typeof issue?.body === "string") {
    if (PRECONDITION_RE.test(issue.body)) {
      return "body states an unmet precondition";
    }
    if (DECOMPOSE_PREREQUISITE_RE.test(issue.body) || hasDoneWhenDecompose(issue.body)) {
      return "body requires decomposition before implementation";
    }
    if (OPEN_QUESTIONS_BEFORE_BUILD_RE.test(issue.body)) {
      return "body has open questions before any build";
    }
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
  const raw = execFileSync("gh", READY_ISSUES_GH_ARGS, { encoding: "utf8" });
  return readyIssuesFromRestPages(JSON.parse(raw));
}

/**
 * {@link filterActionableReady} behind the author gate (#14076).
 *
 * @param {object[]} issues REST issues
 * @param {(number: number) => object[]} [listEvents]
 */
export function claimableReady(issues, listEvents) {
  const { cleared, held } = splitByAuthorTrust(issues, listEvents);
  const { actionable, skipped } = filterActionableReady(cleared);
  return {
    actionable,
    skipped: [...skipped, ...held.map((h) => ({ ...h, untrusted: true }))],
  };
}

/** An outsider's title is not printed: this report is read by the draining agent. */
export function formatReport({ actionable, skipped }) {
  const lines = [
    `actionable: ${actionable.map((issue) => `#${issue.number}`).join(", ") || "none"}`,
    ...skipped.map(({ issue, reason, untrusted }) =>
      untrusted
        ? `skip #${issue.number} (${reason})`
        : `skip #${issue.number} (${reason}): ${issue.title}`
    ),
  ];
  return `${lines.join("\n")}\n`;
}

function runCheck() {
  process.stdout.write(formatReport(claimableReady(listReadyIssues())));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === "check") runCheck();
  else {
    console.error("Usage: node scripts/filter-actionable-ready.mjs check");
    process.exit(1);
  }
}
