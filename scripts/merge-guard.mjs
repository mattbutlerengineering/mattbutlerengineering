#!/usr/bin/env node

/**
 * merge-guard.mjs — the one decision every PR merge in this repo goes through
 * (#10168).
 *
 * Five PRs were merged without `CI Gate` on 2026-11-28 and the merging session
 * could not be identified, so every in-repo merge path now asks this guard
 * first. It refuses a PR held by `needs-review`, on itself or on an issue it
 * closes (the Owner hold, #13854, #13857). Otherwise it refuses unless:
 *   - `CI Gate` is `green` on the PR's CURRENT head SHA, per
 *     `classifyCiGateStatus()` (`gate-missing`, `gate-unattributed`, `failed`,
 *     `pending` and `unknown` all refuse), and
 *   - the other required checks (`Hospitality E2E`, `actionlint`) succeeded on
 *     that head: branch protection does not stop an admin token (#15226), and
 *   - a CI fix names its root cause and guard (ADR-082,
 *     `lib/ci-root-cause-evidence.mjs`), and
 *   - a `tier:*` label is present (mirrors `decideAutoMergeAction` in
 *     `merge-queue-eligibility.mjs`: no classification is not low risk). Any
 *     tier passes — a reviewed `tier:sensitive` PR may still be merged by the
 *     reviewed hand-off; this guard only refuses the unclassified, and
 *   - an agent-authored PR that is not fast-path eligible
 *     (`fast-path-decision.mjs`) has a passing review verdict (#11232, see
 *     `lib/merge-review-evidence.mjs`).
 *
 * Does not touch branch protection; `enforce_admins` stays an Owner decision.
 *
 * Usage (exit 0 = allow, 1 = refuse, 2 = usage error; prints JSON):
 *   node scripts/merge-guard.mjs check --pr <N> [--sha <expected head SHA>] [--arm-auto-merge]
 *
 * `--arm-auto-merge` skips the other required checks: GitHub holds an armed PR until
 * they pass. Only for a caller that runs `gh pr merge --auto` with a non-admin token.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluatePr, fetchHeadShaCheckRuns, isGraphqlBlocked } from "./ci-gate-status.mjs";
import { isFastPathDiff, makePrReaders, NEEDS_REVIEW_LABEL } from "./fast-path-decision.mjs";
import {
  holdCandidateNumbers,
  labelsOf,
  makeCiRootCauseReaders,
  readCiRootCause,
} from "./lib/ci-root-cause-evidence.mjs";
import { findReviewVerdict, isAgentAuthoredPr } from "./lib/merge-review-evidence.mjs";
import { TIER_LABEL_PREFIX } from "./merge-queue-eligibility.mjs";

/** Required on `main` beside `CI Gate`, which reads neither. */
const OTHER_REQUIRED_CHECKS = ["Hospitality E2E", "actionlint"];

const SHA_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Shared-invariant paths where two independently green PRs can collide and
 * break `main` when merged out of order (#13178: dual ADR-074, unmocked API
 * hook, repo-audit manifest drift, shared client/design-system changes; and
 * identical KB page edits that squash-merge drops, #13797).
 * PRs touching any of these must be up to date with `main` before merging.
 */
export const SHARED_INVARIANT_PATTERNS = [
  /^docs\/adr\//,
  /^docs\/kb\//,
  /^scripts\/run-repo-audit\.mjs$/,
  /^scripts\/check-.*\.(?:mjs|js)$/,
  /^apps\/hospitality\/e2e\/api-mocks\.ts$/,
  /^packages\/api-client\/src\//,
  /^packages\/rialto\/src\//,
  /^packages\/types\/src\//,
  /^knip\.jsonc$/,
  /^\.github\/workflows\/ci\.yml$/,
];

/**
 * Returns sorted unique file paths matching {@link SHARED_INVARIANT_PATTERNS}.
 * @param {readonly string[] | null | undefined} files
 * @returns {string[]}
 */
export function sharedInvariantMatches(files) {
  if (!Array.isArray(files)) return [];
  const matches = new Set();
  for (const file of files) {
    if (typeof file !== "string") continue;
    if (SHARED_INVARIANT_PATTERNS.some((re) => re.test(file))) matches.add(file);
  }
  return [...matches].sort();
}

const missingVerdictReason = (headSha) =>
  `agent-authored PR is not fast-path eligible and has no passing review verdict for ${headSha}. ` +
  "Run the `reviewer` subagent on the diff, then post a PR comment as the repo owner whose first " +
  `line is \`reviewer-verdict: pass (score <N>, threshold 7) at ${headSha}\` or ` +
  `\`reviewed-merge: ${headSha} PASS <score>/10\` (the verdict line must name no other SHA), ` +
  "and run the guard again";

/**
 * Pure decision.
 * @param {{
 *   gate?: {state?: string, reason?: string} | null,
 *   labels?: string[] | null,
 *   headSha?: string,
 *   gateSha?: string,
 *   agentAuthored?: boolean,
 *   fastPath?: boolean,
 *   verdict?: "pass"|"flag"|null,
 *   behindBy?: number,
 *   sharedInvariantFiles?: string[],
 * }} input `gate` is a `classifyCiGateStatus` result; `gateSha` is the SHA it
 *   was computed on; `headSha` is the SHA being merged; `verdict` is the newest
 *   review verdict on it.
 * @returns {{ allow: boolean, reason: string }}
 */
export function decideMerge({
  gate,
  labels,
  headSha,
  gateSha,
  agentAuthored,
  fastPath,
  verdict,
  behindBy,
  sharedInvariantFiles,
} = {}) {
  const labelNames = Array.isArray(labels) ? labels : [];
  if (labelNames.includes(NEEDS_REVIEW_LABEL)) {
    return { allow: false, reason: `PR is held: it carries the \`${NEEDS_REVIEW_LABEL}\` label` };
  }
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
  const classified = labelNames.some((l) => l.startsWith(TIER_LABEL_PREFIX));
  if (!classified) {
    return { allow: false, reason: "no tier:* label — tier-classifier has not run" };
  }
  if (agentAuthored && !fastPath && verdict !== "pass") {
    return { allow: false, reason: missingVerdictReason(headSha) };
  }
  if (
    typeof behindBy === "number" &&
    behindBy > 0 &&
    Array.isArray(sharedInvariantFiles) &&
    sharedInvariantFiles.length > 0
  ) {
    return {
      allow: false,
      reason: `PR is behind main by ${behindBy} commit(s) and touches shared-invariant path(s) (${sharedInvariantFiles.join(", ")}) — update branch onto main and re-run CI before merging (#13178)`,
    };
  }
  return { allow: true, reason: "CI Gate green on the current head, tier label present" };
}

/** What the review rule needs; each fetch runs only if the previous leaves it open. */
async function reviewFacts(prNumber, view, headSha, deps, cachedFiles) {
  const agentAuthored = isAgentAuthoredPr(view, deps.fetchCommitMessages(prNumber));
  if (!agentAuthored) return { agentAuthored };
  const verdict = findReviewVerdict(deps.fetchComments(prNumber), headSha);
  if (verdict === "pass") return { agentAuthored, verdict };
  const files = cachedFiles.get();
  const fastPath = await deps.isFastPath(files, view.labels);
  return { agentAuthored, verdict, fastPath };
}

/**
 * Fetch-and-decide with injected fetchers (testable without GitHub).
 * @param {string} prNumber
 * @param {{
 *   viewPr: (pr: string) => {statusCheckRollup?: unknown[]|null, headRefOid: string, labels?: string[], headRefName?: string, body?: string|null, author?: string},
 *   fetchCheckRuns: (sha: string) => unknown[]|null,
 *   fetchRequiredChecks: (sha: string) => Record<string, string|undefined>,
 *   fetchCommitMessages: (pr: string) => string[],
 *   fetchComments: (pr: string) => object[],
 *   fetchFiles: (pr: string) => string[],
 *   isFastPath: (files: string[], labels: string[]) => Promise<boolean>,
 *   fetchBehindBy?: (headSha: string) => number | null,
 * }} deps
 * @param {{ expectedSha?: string, armOnly?: boolean }} [options] SHA the caller reviewed or built
 *   the merge body for; `armOnly` when the caller only enables GitHub auto-merge
 */
export async function evaluateMergeGuard(prNumber, deps, options = {}) {
  const view = deps.viewPr(prNumber);
  const input = {
    gate: evaluatePr(prNumber, { ...deps, viewPr: () => view }),
    labels: view.labels,
    headSha: options.expectedSha ?? view.headRefOid,
    gateSha: view.headRefOid,
  };
  const gated = decideMerge(input);
  if (!gated.allow) return gated;
  const required = options.armOnly ? null : deps.fetchRequiredChecks(input.headSha);
  const unmet = required && OTHER_REQUIRED_CHECKS.find((name) => required[name] !== "success");
  if (unmet) {
    return {
      allow: false,
      reason: `required check ${unmet} is ${required[unmet] ?? "missing"} on ${input.headSha}`,
    };
  }
  const held = holdCandidateNumbers(view.body).find((n) =>
    labelsOf(n, deps).includes(NEEDS_REVIEW_LABEL)
  );
  if (held !== undefined) {
    return {
      allow: false,
      reason: `PR is held: linked issue #${held} carries the \`${NEEDS_REVIEW_LABEL}\` label`,
    };
  }
  const rootCause = readCiRootCause(view, prNumber, deps);
  if (!rootCause.ok) return { allow: false, reason: rootCause.reason };
  let filesValue;
  let filesLoaded = false;
  const cachedFiles = {
    get: () => {
      if (!filesLoaded) {
        filesValue = deps.fetchFiles(prNumber);
        filesLoaded = true;
      }
      return filesValue;
    },
  };
  const fullInput = {
    ...input,
    ...(await reviewFacts(prNumber, view, input.headSha, deps, cachedFiles)),
  };
  const reviewed = decideMerge(fullInput);
  if (!reviewed.allow) return reviewed;
  if (typeof deps.fetchBehindBy === "function") {
    const behindBy = deps.fetchBehindBy(input.headSha);
    if (behindBy === null) {
      return { allow: false, reason: "could not determine how far PR head is behind main" };
    }
    if (behindBy > 0) {
      const sharedInvariantFiles = sharedInvariantMatches(cachedFiles.get());
      return decideMerge({ ...fullInput, behindBy, sharedInvariantFiles });
    }
  }
  return reviewed;
}

const gh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });

function viewPr(pr) {
  try {
    const v = JSON.parse(
      gh([
        "pr",
        "view",
        pr,
        "--json",
        "statusCheckRollup,headRefOid,labels,headRefName,title,body,author",
      ])
    );
    return { ...v, labels: (v.labels ?? []).map((l) => l.name), author: v.author?.login };
  } catch (error) {
    if (!isGraphqlBlocked(error)) throw error;
    const rest = JSON.parse(gh(["api", `repos/{owner}/{repo}/pulls/${pr}`]));
    return {
      statusCheckRollup: null,
      headRefOid: rest.head.sha,
      headRefName: rest.head.ref,
      title: rest.title,
      body: rest.body,
      author: rest.user?.login,
      labels: (rest.labels ?? []).map((l) => l.name),
    };
  }
}

/** Every row of a paginated REST list; `jq` maps each to one JSON line. */
const restRows = (path, jq) =>
  gh(["api", "--paginate", `repos/{owner}/{repo}/${path}?per_page=100`, "--jq", jq])
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

/**
 * Reader for the state of each other required check. `Hospitality E2E` is a commit
 * status; `actionlint` is a check run, and one head can carry several of those.
 */
export function makeRequiredChecksReader(ghApi) {
  return (headSha) => {
    const get = (path) =>
      JSON.parse(ghApi(["api", `repos/{owner}/{repo}/commits/${headSha}/${path}`]));
    const { statuses } = get("status?per_page=100");
    const { check_runs: runs } = get("check-runs?check_name=actionlint");
    const states = runs.map((run) => run.conclusion ?? run.status);
    const counted = states.filter((state) => state !== "cancelled");
    return {
      "Hospitality E2E": statuses.find((s) => s.context === "Hospitality E2E")?.state,
      actionlint: counted.find((state) => state !== "success") ?? counted[0] ?? states[0],
    };
  };
}

const realDeps = {
  viewPr,
  fetchCheckRuns: fetchHeadShaCheckRuns,
  fetchRequiredChecks: makeRequiredChecksReader(gh),
  fetchCommitMessages: (pr) => restRows(`pulls/${pr}/commits`, ".[].commit.message | @json"),
  fetchComments: (pr) =>
    restRows(
      `issues/${pr}/comments`,
      ".[] | {body, author_association, created_at, user: {login: .user.login}} | @json"
    ),
  fetchFiles: makePrReaders(gh).getFiles,
  isFastPath: isFastPathDiff,
  ...makeCiRootCauseReaders(gh),
  fetchBehindBy: (headSha) => {
    const out = gh(["api", `repos/{owner}/{repo}/compare/main...${headSha}`, "--jq", ".behind_by"]);
    const n = Number(out.trim());
    return Number.isInteger(n) && n >= 0 ? n : null;
  },
};

function readFlag(args, name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

async function main(argv) {
  const pr = readFlag(argv, "--pr");
  if (argv[0] !== "check" || !/^\d+$/.test(pr ?? "")) {
    process.stderr.write(
      "Usage: merge-guard.mjs check --pr <N> [--sha <head SHA>] [--arm-auto-merge]\n"
    );
    return 2;
  }
  const print = (decision) =>
    process.stdout.write(`${JSON.stringify({ pr: Number(pr), ...decision })}\n`);
  try {
    const decision = await evaluateMergeGuard(pr, realDeps, {
      expectedSha: readFlag(argv, "--sha") ?? undefined,
      armOnly: argv.includes("--arm-auto-merge"),
    });
    print(decision);
    return decision.allow ? 0 : 1;
  } catch (error) {
    // Fail closed: an unreadable PR is never mergeable.
    print({ allow: false, reason: `could not read PR: ${error.message}` });
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
