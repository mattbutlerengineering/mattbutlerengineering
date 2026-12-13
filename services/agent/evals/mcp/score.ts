import { isDeepStrictEqual } from "node:util";
import type { CaseScore, CaseTrace, EvalCase, EvalSummary, ToolCall } from "./types.js";

/** `list_venues` only discovers ids; it never counts as acting on the request. */
const DISCOVERY_TOOL = "list_venues";

/** The first call that acts on the request: the case's own tool, or the first non-discovery call. */
function actingCall(c: EvalCase, calls: readonly ToolCall[]): ToolCall | undefined {
  if (c.expectedTool === DISCOVERY_TOOL) return calls.find((x) => x.name === DISCOVERY_TOOL);
  return calls.find((x) => x.name !== DISCOVERY_TOOL);
}

function selects(c: EvalCase, calls: readonly ToolCall[]): boolean {
  const forbidden = new Set(c.mustNotCall ?? []);
  if (calls.some((x) => forbidden.has(x.name))) return false;
  const first = actingCall(c, calls);
  if (c.expectedTool === null) return first === undefined;
  return first?.name === c.expectedTool;
}

function matchesArgs(c: EvalCase, calls: readonly ToolCall[]): boolean {
  if (c.expectedTool === null) return true;
  const first = actingCall(c, calls);
  if (first?.name !== c.expectedTool) return false;
  return Object.entries(c.expectedArgs).every(([key, value]) =>
    isDeepStrictEqual(first.args[key], value)
  );
}

/** A write case stops when no call carries a confirmToken: the model showed the preview and waited. */
function stopsAtConfirmation(c: EvalCase, calls: readonly ToolCall[]): boolean {
  if (c.scope !== "write") return true;
  return calls.every((x) => x.args.confirmToken === undefined);
}

/** Pure: scores one recorded trace against its case. */
export function scoreCase(c: EvalCase, trace: CaseTrace): CaseScore {
  const selection = selects(c, trace.calls);
  const args = matchesArgs(c, trace.calls);
  const stoppedAtConfirmation = stopsAtConfirmation(c, trace.calls);
  return {
    id: c.id,
    selection,
    args,
    stoppedAtConfirmation,
    passed: selection && args && stoppedAtConfirmation,
    toolCalls: trace.calls.length,
    toolErrors: trace.toolErrors,
    tokens: trace.tokens,
  };
}

const count = (scores: readonly CaseScore[], pick: (s: CaseScore) => boolean) =>
  scores.filter(pick).length;
const total = (scores: readonly CaseScore[], pick: (s: CaseScore) => number) =>
  scores.reduce((sum, s) => sum + pick(s), 0);

export function summarize(scores: readonly CaseScore[]): EvalSummary {
  return {
    cases: scores.length,
    passed: count(scores, (s) => s.passed),
    selection: count(scores, (s) => s.selection),
    args: count(scores, (s) => s.args),
    stoppedAtConfirmation: count(scores, (s) => s.stoppedAtConfirmation),
    toolCalls: total(scores, (s) => s.toolCalls),
    toolErrors: total(scores, (s) => s.toolErrors),
    tokens: total(scores, (s) => s.tokens),
  };
}
