#!/usr/bin/env node
/**
 * collect-queue-telemetry-from-github.mjs — scheduled backstop for
 * metrics/queue-telemetry.jsonl (#5921, root cause in
 * docs/fixes/queue-telemetry-root-cause.md).
 *
 * In-session rows are only persisted by a prose step in an ephemeral session,
 * so days with no /implement-queue session (or a session that skipped Phase 4)
 * leave gaps. This collector runs on a GitHub Actions runner (where `gh`
 * exists) and derives one pending row per merged agent PR the file does not
 * already cover, so the file keeps gaining rows without a human step.
 *
 * Fidelity tradeoff: tokens, tool uses, duration, model tier and reviewer
 * verdict only exist inside the worker session and cannot be reconstructed
 * from GitHub, so they are written as null. Outcome fields are left null too;
 * reconcile-queue-telemetry.mjs fills them. In-session rows, when present,
 * always win (the store refuses a placeholder for any covered PR).
 *
 * Pure core (`deriveTelemetryRows`) + a thin CLI. Node builtins and sibling
 * modules only (scripts/check-workflow-deps.mjs).
 *
 * Usage: node scripts/collect-queue-telemetry-from-github.mjs [--days 7] [--limit 500]
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr } from "../plugins/acmm/scripts/agent-pr.js";
import {
  appendTelemetryRow,
  coveredPrNumbers,
  readTelemetryRows,
} from "./queue-telemetry-store.mjs";

const CLOSING_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i;

/**
 * Worker-session fields the backfill cannot recover. Single definition: the
 * row builder spreads it and `isBackfillRow` reads it, so the signature cannot
 * drift from what the writer emits (#8817).
 */
const BACKFILL_UNRECOVERABLE = {
  labels: [],
  model_tier: null,
  subagent_tokens: null,
  tool_uses: null,
  duration_ms: null,
};

/**
 * True for a row that still carries the backfill signature: every
 * worker-session field the backfill cannot recover is empty.
 *
 * @param {object} row
 * @returns {boolean}
 */
export function isBackfillRow(row) {
  return (
    (row.labels?.length ?? 0) === 0 &&
    row.model_tier == null &&
    row.subagent_tokens == null &&
    row.tool_uses == null
  );
}

/** @param {unknown} body @returns {number|null} */
export function extractClosedIssue(body) {
  if (typeof body !== "string") return null;
  const m = CLOSING_RE.exec(body);
  return m ? Number(m[1]) : null;
}

/**
 * Derive pending telemetry rows from merged PRs. Pure.
 *
 * @param {Array<object>} prs - `gh pr list --state merged --json ...` output.
 * @param {Array<object>} existingRows - Current queue-telemetry rows.
 * @returns {{ rows: object[], skipped: {existing: number, notAgent: number, noIssue: number} }}
 */
export function deriveTelemetryRows(prs, existingRows) {
  const covered = coveredPrNumbers(existingRows);
  const skipped = { existing: 0, notAgent: 0, noIssue: 0 };
  const rows = [];

  for (const pr of prs) {
    if (!isAgentPr(pr)) {
      skipped.notAgent += 1;
      continue;
    }
    if (covered.has(pr.number)) {
      skipped.existing += 1;
      continue;
    }
    const issue = extractClosedIssue(pr.body);
    if (issue === null) {
      skipped.noIssue += 1;
      continue;
    }
    rows.push({
      issue_number: issue,
      ...BACKFILL_UNRECOVERABLE,
      pr_number: pr.number,
      merged: null,
      ci_first_pass: null,
      rework_cycles: null,
      reviewer_verdict: null,
      claimed_at: pr.createdAt,
      merged_at: null,
      cost_usd: null,
    });
  }

  rows.sort((a, b) => a.claimed_at.localeCompare(b.claimed_at));
  return { rows, skipped };
}

/**
 * `maxBuffer` must exceed execFileSync's 1 MiB default: ~500 PR bodies overflow
 * it, `gh` dies with ENOBUFS, and the daily collector appends no rows at all, so
 * every merged PR reads as unreviewed to review_coverage (#10536).
 */
const GH_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/**
 * @param {string} since `YYYY-MM-DD`
 * @param {number} limit
 * @param {typeof execFileSync} [exec]
 * @returns {Array<object>}
 */
export function readMergedPrs(since, limit, exec = execFileSync) {
  const raw = exec(
    "gh",
    [
      "pr",
      "list",
      "--state",
      "merged",
      "--base",
      "main",
      "--search",
      `merged:>=${since}`,
      "--limit",
      String(limit),
      "--json",
      "number,headRefName,author,body,labels,createdAt,mergedAt",
    ],
    { encoding: "utf8", maxBuffer: GH_MAX_BUFFER_BYTES }
  );
  return JSON.parse(raw);
}

const REST_PAGE_SIZE = 100;
const REST_MAX_PAGES = 30;

/**
 * REST twin of `readMergedPrs` for sessions where GraphQL-backed `gh pr list`
 * answers 403 (Claude Code Remote). Pages newest-updated first: a PR merged in
 * the window was updated in it, so an older tail ends the walk.
 *
 * @param {string} since `YYYY-MM-DD`
 * @param {typeof execFileSync} [exec]
 * @returns {Array<object>} PRs in the `gh pr list --json` shape
 */
export function readMergedPrsRest(since, exec = execFileSync) {
  const merged = [];
  for (let page = 1; page <= REST_MAX_PAGES; page++) {
    const path =
      "repos/{owner}/{repo}/pulls?state=closed&base=main&sort=updated&direction=desc" +
      `&per_page=${REST_PAGE_SIZE}&page=${page}`;
    const batch = JSON.parse(
      exec("gh", ["api", path], { encoding: "utf8", maxBuffer: GH_MAX_BUFFER_BYTES })
    );
    if (!Array.isArray(batch)) throw new Error(`unexpected response from gh api ${path}`);
    merged.push(...batch.filter((pr) => Number.isInteger(pr.number) && pr.merged_at >= since));
    if (batch.length < REST_PAGE_SIZE || batch.at(-1).updated_at < since) break;
  }
  return merged.map((pr) => ({
    number: pr.number,
    headRefName: pr.head?.ref,
    author: { login: pr.user?.login },
    body: pr.body,
    labels: pr.labels,
    createdAt: pr.created_at,
    mergedAt: pr.merged_at,
  }));
}

/** @param {number} days @param {Date} [now] @returns {string} `YYYY-MM-DD` */
export function sinceDate(days, now = new Date()) {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Append a pending row for every merged agent PR the sink does not cover.
 *
 * @param {Array<object>} prs
 * @param {object} [io] - the store's `root`/`readFile`/`writeFile` seam
 * @returns {{ written: number, skipped: {existing: number, notAgent: number, noIssue: number} }}
 */
export function appendMissingRows(prs, io = {}) {
  const { rows, skipped } = deriveTelemetryRows(prs, readTelemetryRows(io));
  const written = rows.filter(
    (row) => appendTelemetryRow(row, { ...io, ifPrAbsent: true }).written
  ).length;
  return { written, skipped };
}

/** @param {string[]} argv @param {string} name @param {number} fallback */
function numArg(argv, name, fallback) {
  const i = argv.indexOf(name);
  const n = i === -1 ? NaN : Number(argv[i + 1]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function main(argv) {
  const days = numArg(argv, "--days", 7);
  // 500, not 100: the repo merges about 390 PRs in 7 days, so a 100 cap dropped
  // every agent PR outside the newest ~2 days and it never got a row (#9308).
  const limit = numArg(argv, "--limit", 500);

  const prs = readMergedPrs(sinceDate(days), limit);
  const { written, skipped } = appendMissingRows(prs);
  console.log(
    `queue-telemetry: ${prs.length} merged PRs scanned, ${written} rows appended ` +
      `(skipped: ${skipped.existing} already recorded, ${skipped.notAgent} non-agent, ${skipped.noIssue} no closing issue)`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2));
}
