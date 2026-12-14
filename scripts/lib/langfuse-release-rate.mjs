/**
 * Per-release Langfuse quality signal (#11917, Owner's "option 3",
 * 2026-12-13): the tool-error and thumbs-down rate over a window of Langfuse
 * scores, keyed off distinct trace ids. Reuses `selectBadTurns` from
 * `scripts/langfuse-triage.mjs` — the same reduction the langfuse-triage
 * skill already does — instead of a second count of the same scores.
 *
 * All I/O (fetching scores, fetching/filing GitHub issues) lives in
 * `scripts/langfuse-release-gate.mjs` and the workflow. Nothing here touches
 * the network.
 */
import { selectBadTurns } from "../langfuse-triage.mjs";

/**
 * No Owner-set figure exists yet (the issue says only "a set limit"), so
 * this starts conservative: a release where a quarter of scored turns hit a
 * tool error is worth a look. `scripts/langfuse-release-gate.mjs` reads
 * `LANGFUSE_TOOL_ERROR_RATE_LIMIT` / `LANGFUSE_THUMBS_DOWN_RATE_LIMIT` to
 * override either without a code change.
 */
export const DEFAULT_TOOL_ERROR_RATE_LIMIT = 0.25;
export const DEFAULT_THUMBS_DOWN_RATE_LIMIT = 0.3;

/**
 * @typedef {{ traceId: string, name: string, value: number }} LangfuseScore
 */

/**
 * @param {LangfuseScore[]} scores every tool-error/user-feedback score in the window
 * @param {{ toolErrorRateLimit?: number, thumbsDownRateLimit?: number }} [limits]
 * @returns {{
 *   totalTraces: number,
 *   toolErrorCount: number,
 *   thumbsDownCount: number,
 *   toolErrorRate: number,
 *   thumbsDownRate: number,
 *   breached: boolean,
 * }}
 */
export function computeReleaseQualitySignal(
  scores,
  {
    toolErrorRateLimit = DEFAULT_TOOL_ERROR_RATE_LIMIT,
    thumbsDownRateLimit = DEFAULT_THUMBS_DOWN_RATE_LIMIT,
  } = {}
) {
  const traceIds = new Set(
    scores.map((s) => s.traceId).filter((id) => typeof id === "string" && id.length > 0)
  );
  const totalTraces = traceIds.size;
  const badTurns = selectBadTurns(scores);
  const toolErrorCount = badTurns.filter((t) => t.reasons.includes("tool-error")).length;
  const thumbsDownCount = badTurns.filter((t) => t.reasons.includes("thumbs-down")).length;

  const toolErrorRate = totalTraces === 0 ? 0 : toolErrorCount / totalTraces;
  const thumbsDownRate = totalTraces === 0 ? 0 : thumbsDownCount / totalTraces;

  // Zero traces is a valid, un-breached result (langfuse-triage's own rule:
  // "zero bad turns is a valid result") — nothing scored yet is not evidence
  // of a regression.
  const breached =
    totalTraces > 0 && (toolErrorRate > toolErrorRateLimit || thumbsDownRate > thumbsDownRateLimit);

  return {
    totalTraces,
    toolErrorCount,
    thumbsDownCount,
    toolErrorRate,
    thumbsDownRate,
    breached,
  };
}
