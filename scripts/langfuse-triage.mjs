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
