#!/usr/bin/env node

/**
 * PR-acceptance metric for the ACMM L3 ("Measured / Enforced") signal.
 *
 * Pulls recent PRs via the GitHub CLI, identifies AI-generated PRs via the
 * repo's canonical `isAgentPr` predicate, computes acceptance rate, and appends
 * one dated entry to the pr-acceptance metric.
 *
 * Usage:
 *   node scripts/pr-metrics.mjs                 # default: last 30 days
 *   node scripts/pr-metrics.mjs --days 90       # configurable window
 *   node scripts/pr-metrics.mjs --dry-run       # compute + print, do not persist
 *
 * Why this exists (acmm:pr-acceptance-metric, L3 feedback-loop):
 *   The L3 maturity signal is "we measure the AI loop itself, not just
 *   the code." Acceptance rate is the simplest meta-metric: of the AI PRs
 *   we open, what fraction merges? A drop across two consecutive runs is
 *   the earliest signal that something in the loop has regressed.
 */

import { createGhClient } from "@mbe/gh-client";
import { fetchDayRange, RANGE_FETCH_LIMIT } from "./fetch-day-range.mjs";
import { read, write, resolvePath } from "./metrics-store.mjs";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr } from "../plugins/acmm/scripts/agent-pr.js";

/**
 * @typedef {{
 *   number: number,
 *   title: string,
 *   state: string,
 *   headRefName: string,
 *   createdAt: string,
 *   closedAt: string | null,
 *   mergedAt: string | null,
 *   labels: Array<{ name: string }>
 * }} PR
 */

/**
 * Filter PRs to those whose terminal event (merge or close) falls at or
 * after `sinceMs`. Open PRs are excluded — they haven't been decided yet.
 *
 * @param {PR[]} prs
 * @param {number} sinceMs
 * @returns {PR[]}
 */
export function filterPrsInWindow(prs, sinceMs) {
  return prs.filter((p) => {
    const terminal = p.mergedAt ?? p.closedAt;
    if (!terminal) return false;
    return new Date(terminal).getTime() >= sinceMs;
  });
}

/**
 * Build the pr-acceptance metric entry from an already-windowed set of PRs.
 *
 * AI-PR identification defers to `isAgentPr`, the repo's one canonical predicate
 * (agent-authored label / agent branch prefix, minus bookkeeping PRs) —
 * see `plugins/acmm/scripts/agent-pr.js` (#6380). This module used to carry its own
 * four-branch-regex-plus-has-pr copy that omitted the `agent-authored` leg
 * entirely (#5012), undercounting genuinely agent-authored PRs that don't
 * match a branch regex.
 *
 * @param {PR[]} windowPrs
 * @param {number} days
 * @param {string} date - ISO date string (YYYY-MM-DD) for the entry.
 * @returns {{
 *   date: string,
 *   window_days: number,
 *   total_ai_prs: number,
 *   merged: number,
 *   rejected: number,
 *   acceptance_rate: number | null,
 * }}
 */
export function buildAcceptanceEntry(windowPrs, days, date) {
  const aiPrs = windowPrs.filter(isAgentPr);
  const merged = aiPrs.filter((p) => p.mergedAt !== null);
  const rejected = aiPrs.filter((p) => p.state === "CLOSED" && p.mergedAt === null);
  const totalAiPrs = merged.length + rejected.length;
  const acceptanceRate =
    totalAiPrs === 0 ? null : Math.round((merged.length / totalAiPrs) * 100) / 100;

  return {
    date,
    window_days: days,
    total_ai_prs: totalAiPrs,
    merged: merged.length,
    rejected: rejected.length,
    acceptance_rate: acceptanceRate,
  };
}

export const PR_FETCH_LIMIT = RANGE_FETCH_LIMIT;
const PR_JSON_FIELDS = "number,title,state,headRefName,author,createdAt,closedAt,mergedAt,labels";

/**
 * Fetch every PR closed or merged within [fromDay, toDay] (inclusive
 * YYYY-MM-DD), never a truncated count: see {@link fetchDayRange}.
 *
 * @param {{ pr: { list: (args: string[]) => PR[] } }} ghClient
 * @param {string} fromDay
 * @param {string} toDay
 * @param {number} [limit]
 * @param {string} [fields] - `--json` fields; must include `number`, the
 *   de-duplication key when a range is split.
 * @returns {PR[]}
 */
export function fetchClosedPrsInRange(
  ghClient,
  fromDay,
  toDay,
  limit = PR_FETCH_LIMIT,
  fields = PR_JSON_FIELDS
) {
  return fetchDayRange(
    (range, max) =>
      ghClient.pr.list([
        "--state",
        "all",
        "--search",
        `closed:${range}`,
        "--limit",
        String(max),
        "--json",
        fields,
      ]),
    fromDay,
    toDay,
    limit
  );
}

/**
 * CLI entrypoint — pulls PRs via `gh`, computes the entry, prints a summary,
 * and persists it (unless `--dry-run`).
 */
export function run() {
  const args = process.argv.slice(2);
  const DRY_RUN = args.includes("--dry-run");
  const daysIdx = args.indexOf("--days");
  const DAYS = daysIdx >= 0 ? parseInt(args[daysIdx + 1] ?? "30", 10) : 30;

  const sinceMs = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const since = new Date(sinceMs).toISOString().slice(0, 10);

  const ghClient = createGhClient();

  /** @type {PR[]} */
  let allPrs;
  try {
    allPrs = fetchClosedPrsInRange(ghClient, since, new Date().toISOString().slice(0, 10));
  } catch (err) {
    console.error(`PR fetch failed: ${err.message}`);
    process.exit(1);
    return;
  }

  const windowPrs = filterPrsInWindow(allPrs, sinceMs);
  const date = new Date().toISOString().slice(0, 10);
  const entry = buildAcceptanceEntry(windowPrs, DAYS, date);

  console.log("");
  console.log(`PR acceptance metric — last ${DAYS} days (since ${since})`);
  console.log("");
  console.log(
    `  Total AI PRs decided: ${entry.total_ai_prs}  (merged: ${entry.merged}, rejected: ${entry.rejected})`
  );
  if (entry.total_ai_prs > 0) {
    console.log(`  Acceptance rate:      ${(entry.acceptance_rate * 100).toFixed(1)}%`);
  }
  console.log("");

  if (DRY_RUN) {
    console.log("--dry-run: not writing. Entry would have been:");
    console.log(JSON.stringify(entry, null, 2));
    return;
  }

  // Read existing entries (missing / corrupt / non-array → start fresh),
  // then append and persist through the metrics store.
  const metricsPath = resolvePath("pr-acceptance");
  let entries = [];
  try {
    const existing = read("pr-acceptance");
    if (Array.isArray(existing)) {
      entries = existing;
    } else if (existing !== null) {
      console.error(`Expected array in ${metricsPath}, got ${typeof existing}. Resetting.`);
    }
  } catch {
    console.error(`Failed to parse ${metricsPath}. Starting fresh.`);
  }

  entries.push(entry);
  write("pr-acceptance", entries);

  console.log(`Appended entry to: ${metricsPath}`);
  console.log(`Total entries: ${entries.length}`);
}

// Run when invoked directly (not imported by tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  run();
}
