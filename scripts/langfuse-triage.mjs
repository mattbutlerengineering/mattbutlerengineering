/**
 * Pure decisions behind the langfuse-triage skill (#11652).
 *
 * A bad chat turn is one with a `tool-error` score or a thumbs-down
 * `user-feedback` score (value 0). Issues are keyed on the 32-hex Langfuse
 * trace id in the body, never the title, and carry no chat text. A dedup
 * search that could not run is a skip, never "no existing issues".
 */

const TRACE_ID_RE = /^[0-9a-f]{32}$/;
const TRACE_LINE_RE = /\*\*Langfuse trace:\*\*\s*([0-9a-f]{32})\b/;

/** Parses the trace id from a `**Langfuse trace:** <id>` body line, or null. */
export function extractTraceId(body) {
  if (typeof body !== "string") return null;
  const match = body.match(TRACE_LINE_RE);
  return match ? match[1] : null;
}

/** Reduces Langfuse scores to one `{ traceId, reasons }` entry per bad trace. */
export function selectBadTurns(scores) {
  const byTrace = new Map();
  for (const s of scores) {
    if (!TRACE_ID_RE.test(s.traceId ?? "")) continue;
    let reason = null;
    if (s.name === "tool-error") reason = "tool-error";
    else if (s.name === "user-feedback" && s.value === 0) reason = "thumbs-down";
    if (!reason) continue;
    const reasons = byTrace.get(s.traceId) ?? [];
    if (!reasons.includes(reason)) reasons.push(reason);
    byTrace.set(s.traceId, reasons);
  }
  return [...byTrace].map(([traceId, reasons]) => ({ traceId, reasons }));
}

/**
 * @param {string} traceId candidate trace id
 * @param {Array<{number: number, state: string, body: string}> | null} existingIssues
 *   issues in every state, or null when the search could not run
 * @returns {{ action: "file" | "skip", reason: string, matchedIssue?: number }}
 */
export function decideLangfuseDedup(traceId, existingIssues) {
  if (existingIssues === null) return { action: "skip", reason: "search-unavailable" };
  if (!TRACE_ID_RE.test(traceId ?? "")) {
    return { action: "skip", reason: "unparseable-candidate-id" };
  }
  const match = existingIssues.find((i) => extractTraceId(i.body) === traceId);
  if (!match) return { action: "file", reason: "no-match" };
  const isOpen = String(match.state).toUpperCase() === "OPEN";
  return {
    action: "skip",
    reason: isOpen ? "open-match" : "closed-match",
    matchedIssue: match.number,
  };
}

/** EU cloud default (#11221's same default for the agent-api Langfuse SDK). */
const DEFAULT_LANGFUSE_BASE_URL = "https://cloud.langfuse.com";

/**
 * The Langfuse UI route for a trace, under the configured (or default) base
 * url (#11917). Used only in an issue body, never logged or printed with
 * chat text alongside it.
 *
 * @param {string} traceId
 * @param {string} [baseUrl] LANGFUSE_BASE_URL, or "" for the EU cloud default
 * @returns {string}
 */
export function buildLangfuseTraceUrl(traceId, baseUrl) {
  const base = (baseUrl || DEFAULT_LANGFUSE_BASE_URL).replace(/\/+$/, "");
  return `${base}/trace/${traceId}`;
}

/**
 * Builds the `bug,langfuse` issue for one bad turn (#11917's per-release
 * gate, same shape the langfuse-triage skill's own SKILL.md step 4
 * documents): trace id, reasons, route, score timestamp and the Langfuse UI
 * link. Never prompt text, response text or feedback comments — those never
 * reach this function in the first place, only ids and reason codes.
 *
 * @param {{ traceId: string, reasons: string[] }} badTurn
 * @param {{ route: string, scoreTimestamp: string, langfuseBaseUrl: string }} context
 * @returns {{ title: string, body: string }}
 */
export function buildBadTurnIssue(badTurn, { route, scoreTimestamp, langfuseBaseUrl }) {
  const traceUrl = buildLangfuseTraceUrl(badTurn.traceId, langfuseBaseUrl);
  return {
    title: `Langfuse bad chat turn: ${badTurn.reasons.join(", ")} [${badTurn.traceId.slice(0, 8)}]`,
    body: [
      `**Langfuse trace:** ${badTurn.traceId}`,
      "",
      `**Reasons:** ${badTurn.reasons.join(", ")}`,
      "",
      `**Route:** ${route}`,
      "",
      `**Score timestamp:** ${scoreTimestamp}`,
      "",
      `**Trace link:** ${traceUrl}`,
      "",
      "Found by the per-release Langfuse quality gate (#11917). Open the trace",
      "in Langfuse to read the turn; this issue carries no chat text.",
    ].join("\n"),
  };
}
