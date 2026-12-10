/**
 * The two facts `merge-guard.mjs` needs for its review rule (#11232): is this
 * PR agent work, and what does its newest review verdict say about the head
 * being merged. Pure.
 */

import { isAgentPr, isBookkeepingPr } from "../../plugins/acmm/scripts/agent-pr.js";
import { MIN_SCORE, parseVerdict } from "../reviewed-merge.mjs";
import { isAutomationComment } from "./automation-marker.mjs";

/**
 * Footers agents leave in PR bodies. `isAgentPr` (label or worker branch) misses
 * most routine and cloud-session PRs: they share the Owner's login, and many
 * never get the `agent-authored` label.
 */
const AGENT_BODY_PATTERNS = [
  /Generated with \[Claude Code\]/,
  /https:\/\/claude\.ai\/code\b/,
  /<!-- CURSOR_AGENT_PR_BODY_BEGIN -->/,
];
const AGENT_TRAILER_RE = /^Co-Authored-By:\s*(?:Claude|Cursor)\b/im;

/**
 * @param {import("../../plugins/acmm/scripts/agent-pr.js").AgentPrShape & {body?: string|null}} pr
 * @param {readonly string[]} commitMessages
 * @returns {boolean}
 */
export function isAgentAuthoredPr(pr, commitMessages) {
  if (isBookkeepingPr(pr)) return false;
  const body = pr.body ?? "";
  return (
    isAgentPr(pr) ||
    isAutomationComment(body) ||
    AGENT_BODY_PATTERNS.some((p) => p.test(body)) ||
    commitMessages.some((m) => AGENT_TRAILER_RE.test(m))
  );
}

const REVIEWER_VERDICT_RE = /^reviewer-verdict:\s*(pass|flag|error)\b(.*)$/;
const NAMED_SHA_RE = /\bat\s+([0-9a-f]{7,40})\b/;

/** One comment's verdict on `headSha`, or null when it says nothing about it. */
function verdictOn(body, headSha) {
  const first = String(body ?? "")
    .split("\n", 1)[0]
    .trim();

  const gated = REVIEWER_VERDICT_RE.exec(first);
  if (gated) {
    const named = NAMED_SHA_RE.exec(gated[2])?.[1];
    if (named && !headSha.startsWith(named)) return null;
    return gated[1] === "pass" ? "pass" : "flag";
  }

  // `PASS fast-path` records that no review ran, so it is not evidence of one.
  const routine = parseVerdict(first);
  if (!routine || routine.fastPath || routine.sha !== headSha) return null;
  return routine.score >= MIN_SCORE ? "pass" : "flag";
}

/**
 * The newest verdict about `headSha` among the repository owner's comments
 * (agents post as the owner; anyone else could type the marker).
 *
 * @param {Array<{body: string, author_association: string, created_at: string}>} comments
 * @param {string} headSha
 * @returns {"pass"|"flag"|null}
 */
export function findReviewVerdict(comments, headSha) {
  const verdicts = comments
    .filter((c) => c.author_association === "OWNER")
    .map((c) => ({ verdict: verdictOn(c.body, headSha), at: String(c.created_at) }))
    .filter((v) => v.verdict !== null)
    .toSorted((a, b) => b.at.localeCompare(a.at));
  return verdicts[0]?.verdict ?? null;
}
