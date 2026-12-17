/**
 * REST-only GitHub source for the queue-telemetry reconciler.
 *
 * Returns the facts `reconcileTelemetryRow` consumes. Uses `gh api` REST
 * paths only: GraphQL-backed `gh pr/issue` subcommands answer HTTP 403 in
 * Claude Code Remote sessions (gotchas.md § Claude Code Remote).
 */

import { execFileSync } from "node:child_process";
import { decideFastPath } from "../fast-path-decision.mjs";
import { loadSourceClassifier } from "./source-classifier.mjs";

// Three published verdict formats, one alternative each (#9308):
//   `Review gate (inline): **PASS 9/10** — ...` -- legacy; the verdict is the
//     first bold token after the "Review gate" label, so "tests PASS" never
//     matches.
//   `reviewer-verdict: pass (score 8, threshold 7)` -- the `verdict` hook's
//     output line (.claude/implement-queue.md § verdict).
//   `reviewed-merge: <head sha> PASS 9/10` -- a cloud routine's verdict
//     (scripts/reviewed-merge.mjs). `PASS fast-path` is a merge without a
//     review, so it is deliberately not matched.
// The last two must start a line, so prose quoting the format never matches.
const VERDICT_RE =
  /Review gate[^*\n]*\*\*\s*(PASS|FLAG)\b|^reviewer-verdict:\s*(pass|flag)\b|^reviewed-merge: [0-9a-f]{40} (PASS) \d{1,2}\/10/gim;

/**
 * @param {string[]} commentBodies
 * @returns {"pass"|"flag"|null} the LAST verdict (a retry re-reviews)
 */
export function parseReviewerVerdict(commentBodies) {
  let verdict = null;
  for (const body of commentBodies ?? []) {
    if (typeof body !== "string") continue;
    for (const m of body.matchAll(VERDICT_RE)) verdict = (m[1] ?? m[2] ?? m[3]).toLowerCase();
  }
  return verdict;
}

/**
 * Did `CI Gate` pass on the PR's FIRST head SHA? Pass only that SHA's data.
 * CI Gate is published as a check run and a commit status (#4025); any
 * failure wins, since a first pass that needed a rerun was not a first pass.
 *
 * @param {{ checkRuns?: object[], statuses?: object[] }} input
 * @returns {boolean|null} null when neither source has a CI Gate result
 */
export function ciGateFirstPass({ checkRuns = [], statuses = [] } = {}) {
  const results = [
    ...checkRuns
      .filter((c) => c?.name === "CI Gate" && c.status !== "in_progress")
      .map((c) => c.conclusion),
    ...statuses.filter((s) => s?.context === "CI Gate").map((s) => s.state),
  ].filter((r) => typeof r === "string" && r !== "pending");
  if (results.length === 0) return null;
  if (results.some((r) => r === "failure" || r === "error" || r === "timed_out")) return false;
  return results.some((r) => r === "success") ? true : null;
}

function defaultGhApi(path) {
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf-8" }));
}

const REPO = "repos/{owner}/{repo}";

// Loaded once from source (null when this Node cannot) so fetchPrFacts stays
// synchronous; a null classifier fails closed: no PR is read as fast-path.
const sourceClassifier = await loadSourceClassifier();

const FILES_PAGE = 100;

/**
 * Was this merged, verdict-less PR a low-risk fast-path merge (no review by
 * design, #12602)? Same decision `merge-guard.mjs` makes. Fails closed on no
 * classifier or a file list that may be truncated at one page.
 */
function isFastPathMerge(prNumber, pr, { ghApi, classifier }) {
  if (!classifier) return false;
  const files = (ghApi(`${REPO}/pulls/${prNumber}/files?per_page=${FILES_PAGE}`) ?? []).map(
    (f) => f.filename
  );
  if (files.length >= FILES_PAGE) return false;
  const labels = (pr.labels ?? []).map((l) => l.name);
  return decideFastPath({ files, labels, freshness: { trusted: true }, classifier }).fastPath;
}

/**
 * @param {number} prNumber
 * @param {{ ghApi?: (path: string) => any }} [opts] - injected REST reader
 * @returns {Promise<object>|object} never throws; `{ error }` on failure
 */
export function fetchPrFacts(
  prNumber,
  { ghApi = defaultGhApi, classifier = sourceClassifier } = {}
) {
  try {
    const pr = ghApi(`${REPO}/pulls/${prNumber}`);
    const state = pr.merged_at ? "MERGED" : pr.state === "open" ? "OPEN" : "CLOSED";

    const commits = ghApi(`${REPO}/pulls/${prNumber}/commits?per_page=1`);
    const firstSha = Array.isArray(commits) ? commits[0]?.sha : undefined;
    let firstPass = null;
    if (firstSha) {
      const checks = ghApi(`${REPO}/commits/${firstSha}/check-runs?per_page=100`);
      const statuses = ghApi(`${REPO}/commits/${firstSha}/statuses?per_page=100`);
      firstPass = ciGateFirstPass({ checkRuns: checks?.check_runs ?? [], statuses });
    }

    const comments = ghApi(`${REPO}/issues/${prNumber}/comments?per_page=100`);
    const reviewerVerdict = parseReviewerVerdict((comments ?? []).map((c) => c.body));
    const fastPath =
      state === "MERGED" &&
      reviewerVerdict === null &&
      isFastPathMerge(prNumber, pr, { ghApi, classifier });
    return {
      state,
      mergedAt: pr.merged_at ?? null,
      commitCount: Number.isInteger(pr.commits) ? pr.commits : null,
      ciGateFirstPass: firstPass,
      reviewerVerdict,
      ...(fastPath ? { fastPath: true } : {}),
    };
  } catch (err) {
    const message = String(err?.message ?? err);
    return { error: /\b404\b|Not Found/i.test(message) ? "pr-not-found" : message };
  }
}
