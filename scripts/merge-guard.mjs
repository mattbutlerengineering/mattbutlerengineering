#!/usr/bin/env node

/**
 * merge-guard.mjs — the one decision every PR merge in this repo goes through
 * (#10168).
 *
 * Five PRs were merged without `CI Gate` on 2026-11-28 and the merging session
 * could not be identified, so every in-repo merge path now asks this guard
 * first. It refuses unless:
 *   - `CI Gate` is `green` on the PR's CURRENT head SHA, per
 *     `classifyCiGateStatus()` (`gate-missing`, `gate-unattributed`, `failed`,
 *     `pending` and `unknown` all refuse), and
 *   - a `tier:*` label is present (mirrors `decideAutoMergeAction` in
 *     `merge-queue-eligibility.mjs`: no classification is not low risk). Any
 *     tier passes — a reviewed `tier:sensitive` PR may still be merged by the
 *     reviewed hand-off; this guard only refuses the unclassified.
 *
 * Does not touch branch protection; `enforce_admins` stays an Owner decision.
 *
 * Usage (exit 0 = allow, 1 = refuse, 2 = usage error; prints JSON):
 *   node scripts/merge-guard.mjs check --pr <N> [--sha <expected head SHA>]
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluatePr, fetchHeadShaCheckRuns, isGraphqlBlocked } from "./ci-gate-status.mjs";
import { TIER_LABEL_PREFIX } from "./merge-queue-eligibility.mjs";

const SHA_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Pure decision.
 * @param {{
 *   gate?: {state?: string, reason?: string} | null,
 *   labels?: string[] | null,
 *   headSha?: string,
 *   gateSha?: string,
 * }} input `gate` is a `classifyCiGateStatus` result; `gateSha` is the SHA it
 *   was computed on; `headSha` is the SHA being merged.
 * @returns {{ allow: boolean, reason: string }}
 */
export function decideMerge({ gate, labels, headSha, gateSha } = {}) {
  const state = gate?.state ?? "unknown";
  if (state !== "green") {
    return { allow: false, reason: `CI Gate is ${state}: ${gate?.reason ?? "no classification"}` };
  }
  if (!SHA_PATTERN.test(headSha ?? "") || headSha !== gateSha) {
    return {
      allow: false,
      reason: `CI Gate was not read on the head being merged (head ${headSha ?? "unknown"}, gate ${gateSha ?? "unknown"})`,
    };
  }
  const classified = (Array.isArray(labels) ? labels : []).some((l) =>
    l.startsWith(TIER_LABEL_PREFIX)
  );
  if (!classified) {
    return { allow: false, reason: "no tier:* label — tier-classifier has not run" };
  }
  return { allow: true, reason: "CI Gate green on the current head, tier label present" };
}

/**
 * Fetch-and-decide with injected fetchers (testable without GitHub).
 * @param {string} prNumber
 * @param {{ viewPr: (pr: string) => {statusCheckRollup?: unknown[]|null, headRefOid: string, labels?: string[]}, fetchCheckRuns: (sha: string) => unknown[]|null }} deps
 * @param {{ expectedSha?: string }} [options] SHA the caller reviewed or built the merge body for
 */
export function evaluateMergeGuard(prNumber, deps, options = {}) {
  const view = deps.viewPr(prNumber);
  const gate = evaluatePr(prNumber, { ...deps, viewPr: () => view });
  return decideMerge({
    gate,
    labels: view.labels,
    headSha: options.expectedSha ?? view.headRefOid,
    gateSha: view.headRefOid,
  });
}

function viewPr(pr) {
  try {
    const v = JSON.parse(
      execFileSync("gh", ["pr", "view", pr, "--json", "statusCheckRollup,headRefOid,labels"], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
      })
    );
    return { ...v, labels: (v.labels ?? []).map((l) => l.name) };
  } catch (error) {
    if (!isGraphqlBlocked(error)) throw error;
    const rest = JSON.parse(
      execFileSync("gh", ["api", `repos/{owner}/{repo}/pulls/${pr}`], { encoding: "utf-8" })
    );
    return {
      statusCheckRollup: null,
      headRefOid: rest.head.sha,
      labels: (rest.labels ?? []).map((l) => l.name),
    };
  }
}

function readFlag(args, name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

function main(argv) {
  const pr = readFlag(argv, "--pr");
  if (argv[0] !== "check" || !/^\d+$/.test(pr ?? "")) {
    process.stderr.write("Usage: merge-guard.mjs check --pr <N> [--sha <head SHA>]\n");
    return 2;
  }
  const print = (decision) =>
    process.stdout.write(`${JSON.stringify({ pr: Number(pr), ...decision })}\n`);
  try {
    const decision = evaluateMergeGuard(
      pr,
      { viewPr, fetchCheckRuns: fetchHeadShaCheckRuns },
      { expectedSha: readFlag(argv, "--sha") ?? undefined }
    );
    print(decision);
    return decision.allow ? 0 : 1;
  } catch (error) {
    // Fail closed: an unreadable PR is never mergeable.
    print({ allow: false, reason: `could not read PR: ${error.message}` });
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
