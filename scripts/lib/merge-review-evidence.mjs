/**
 * The two facts `merge-guard.mjs` needs for its review rule (#11232): is this
 * PR agent work, and what does its newest review verdict say about the head
 * being merged. Pure.
 */

// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr, isBookkeepingPr } from "../../plugins/acmm/scripts/agent-pr.js";
import { isTrustedVerdictAuthor, MIN_SCORE, parseVerdict } from "../reviewed-merge.mjs";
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

const REVIEWER_VERDICT_RE = /^reviewer-verdict:\s*(pass|flag|error)\b(.*)$/i;
/** `parseVerdict` reads only PASS lines. */
const ROUTINE_FLAG_RE = /^reviewed-merge:\s*([0-9a-f]{7,40})\s+(?:flag|error)\b/i;
/** Anything SHA-shaped, in any wording. A long number or all-hex word matches too: fails closed. */
const SHA_RE = /(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/gi;
/** The SHA in verdict position: `at <sha>` straight after the word or its score. */
const JUDGED_SHA_RE = /^\s*(?:\([^)]*\)|\d+(?:\.\d+)?\/10)?\s*at\s+(?:head\s+)?([0-9a-f]{7,40})\b/i;
/** `score 8`, `score 9/10` or a bare `8/10`; the first one stated. */
const SCORE_RE = /\bscore\b[\s:=]*(\d+(?:\.\d+)?)|(?<![\d./])(\d+(?:\.\d+)?)\s*\/\s*10(?!\d)/i;

const isHead = (headSha, sha) => headSha.startsWith(sha.toLowerCase());

/**
 * The verdict in the rest of a `reviewer-verdict:` line. A pass counts only if
 * every SHA it names is the head. A flag is dropped only if its verdict position
 * says it judged another head, so a SHA mentioned later cannot revive an older pass.
 */
function gatedVerdict(word, rest, headSha) {
  const stated = SCORE_RE.exec(rest);
  const lowScore = stated !== null && Number(stated[1] ?? stated[2]) < MIN_SCORE;
  if (word === "pass" && !lowScore) {
    const named = rest.match(SHA_RE) ?? [];
    return named.every((sha) => isHead(headSha, sha)) ? "pass" : null;
  }
  const judged = JUDGED_SHA_RE.exec(rest)?.[1];
  return judged && !isHead(headSha, judged) ? null : "flag";
}

/** One comment's verdict on `headSha`, or null when it says nothing about it. */
function verdictOn(body, headSha) {
  const first = String(body ?? "")
    .split("\n", 1)[0]
    .trim();

  const gated = REVIEWER_VERDICT_RE.exec(first);
  if (gated) return gatedVerdict(gated[1].toLowerCase(), gated[2], headSha);

  const flagged = ROUTINE_FLAG_RE.exec(first);
  if (flagged) return isHead(headSha, flagged[1]) ? "flag" : null;

  // `PASS fast-path` records that no review ran, so it is not evidence of one.
  const routine = parseVerdict(first);
  if (!routine || routine.fastPath || routine.sha !== headSha) return null;
  return routine.score >= MIN_SCORE ? "pass" : "flag";
}

/**
 * The newest verdict about `headSha` among trusted reviewer comments
 * (repository owner or trusted reviewer bot; anyone else could type the marker).
 *
 * @param {Array<{body: string, author_association: string, created_at: string, user?: {login?: string}}>} comments
 * @param {string} headSha
 * @returns {"pass"|"flag"|null}
 */
export function findReviewVerdict(comments, headSha) {
  const verdicts = comments
    .filter((c) => isTrustedVerdictAuthor(c))
    .map((c) => ({ verdict: verdictOn(c.body, headSha), at: String(c.created_at) }))
    .filter((v) => v.verdict !== null)
    .toSorted((a, b) => b.at.localeCompare(a.at));
  return verdicts[0]?.verdict ?? null;
}
