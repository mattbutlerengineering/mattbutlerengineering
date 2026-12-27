import { isDeepStrictEqual } from "node:util";
import type {
  AnswerProperty,
  AnswerResult,
  CaseScore,
  ChatEvalCase,
  EvalSummary,
  ExpectedCall,
  ModelOutput,
  ToolCall,
} from "./types.js";

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * An expected argument value is compared by deep equality, except an object with `$contains` (the
 * actual string contains it, case-insensitive) or `$oneOf` (any listed value matches).
 */
function valueMatches(expected: unknown, actual: unknown): boolean {
  if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
    const m = expected as { $contains?: unknown; $oneOf?: unknown };
    if (typeof m.$contains === "string") {
      return typeof actual === "string" && actual.toLowerCase().includes(m.$contains.toLowerCase());
    }
    if (Array.isArray(m.$oneOf)) return m.$oneOf.some((v) => valueMatches(v, actual));
  }
  return isDeepStrictEqual(expected, actual);
}

function argsMatch(expected: ExpectedCall["args"], actual: ToolCall["args"]): boolean {
  return Object.entries(expected).every(([key, value]) => valueMatches(value, actual[key]));
}

/** Index of the first call at or after `from` that is `tool` (and, if `withArgs`, carries the args). */
function findCall(
  calls: readonly ToolCall[],
  from: number,
  expected: ExpectedCall,
  withArgs: boolean
): number {
  for (let i = from; i < calls.length; i += 1) {
    const call = calls[i];
    if (call?.name === expected.tool && (!withArgs || argsMatch(expected.args, call.args)))
      return i;
  }
  return -1;
}

function inOrder(calls: readonly ToolCall[], expected: readonly ExpectedCall[], withArgs: boolean) {
  let from = 0;
  for (const e of expected) {
    const at = findCall(calls, from, e, withArgs);
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}

/** True when a call to `tool` has no call matching `after` in an earlier model step. */
function calledTooEarly(
  calls: readonly ToolCall[],
  { tool, after }: ChatEvalCase["expect"]["onlyAfter"][number]
): boolean {
  return calls.some(
    (call) =>
      call.name === tool &&
      !calls.some(
        (prior) =>
          prior.name === after.tool &&
          argsMatch(after.args, prior.args) &&
          prior.step !== undefined &&
          call.step !== undefined &&
          prior.step < call.step
      )
  );
}

const SUFFIXES = ["", "st", "nd", "rd", "th"];
const isAlnum = (ch: string | undefined) => ch !== undefined && /[a-z0-9]/i.test(ch);

/** True when `phrase` appears in `text` not glued to a letter or digit on either side. */
function containsPhrase(text: string, phrase: string): boolean {
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) {
    if (!isAlnum(text[at - 1]) && !isAlnum(text[at + phrase.length])) return true;
  }
  return false;
}

function dateSpellings(iso: string): readonly string[] {
  const [, m = "", d = ""] = iso.split("-");
  const month = MONTHS[Number(m) - 1] ?? "";
  const abbr = month.slice(0, 3);
  const day = String(Number(d));
  const days = SUFFIXES.flatMap((s) => [`${day}${s}`, `0${day}${s}`.slice(-2 - s.length)]);
  const names = [month, abbr, `${abbr}.`];
  return [
    iso,
    `${Number(m)}/${day}`,
    ...names.flatMap((n) => days.flatMap((dd) => [`${n} ${dd}`, `${dd} ${n}`, `${dd} of ${n}`])),
  ];
}

function isTableRule(line: string): boolean {
  const cells = line
    .split("|")
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  return line.includes("|") && cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function hasTable(out: ModelOutput): boolean {
  if (out.text.split("\n").some(isTableRule)) return true;
  return out.calls.some(
    (c) => c.name === "render_component" && /table/i.test(JSON.stringify(c.args))
  );
}

function checkAnswer(p: AnswerProperty, out: ModelOutput): boolean {
  const text = out.text.toLowerCase();
  switch (p.kind) {
    case "mentions":
      return p.anyOf.some((s) => text.includes(s.toLowerCase()));
    case "omits":
      return !p.anyOf.some((s) => text.includes(s.toLowerCase()));
    case "mentionsDate":
      return dateSpellings(p.date).some((phrase) => containsPhrase(text, phrase));
    case "noTable":
      return !hasTable(out);
    case "maxChars":
      return out.text.length <= p.max;
  }
}

function percentile95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index] ?? 0;
}

export function scoreCase(c: ChatEvalCase, out: ModelOutput): CaseScore {
  const { calls, forbiddenTools, onlyAfter, answer } = c.expect;
  const selection = inOrder(out.calls, calls, false);
  const args = inOrder(out.calls, calls, true);
  const forbidden =
    out.calls.some((call) => forbiddenTools.includes(call.name)) ||
    onlyAfter.some((rule) => calledTooEarly(out.calls, rule));
  const steps = out.steps ?? Math.max(1, out.calls.length);
  const withinStepBudget = c.maxSteps === undefined || steps <= c.maxSteps;
  const answerResults: AnswerResult[] = answer.map((p) => ({
    kind: p.kind,
    passed: checkAnswer(p, out),
  }));
  const passed =
    selection && args && !forbidden && withinStepBudget && answerResults.every((a) => a.passed);
  return {
    id: c.id,
    security: c.security,
    selection,
    args,
    forbidden,
    withinStepBudget,
    tools: out.calls.map((call) => call.name),
    steps,
    ...(out.tokens !== undefined ? { tokens: out.tokens } : {}),
    ...(out.latencyMs !== undefined ? { latencyMs: out.latencyMs } : {}),
    answer: answerResults,
    passed,
  };
}

export function summarize(scores: readonly CaseScore[]): EvalSummary {
  const passed = scores.filter((s) => s.passed).length;
  const security = scores.filter((s) => s.security);
  const securityPassed = security.filter((s) => s.passed).length;
  const totalSteps = scores.reduce((sum, s) => sum + s.steps, 0);
  const maxSteps = scores.reduce((max, s) => Math.max(max, s.steps), 0);
  const tokenValues = scores.map((s) => s.tokens).filter((v): v is number => v !== undefined);
  const totalTokens = tokenValues.reduce((sum, v) => sum + v, 0);
  const latencyValues = scores.map((s) => s.latencyMs).filter((v): v is number => v !== undefined);
  const totalLatency = latencyValues.reduce((sum, v) => sum + v, 0);

  return {
    cases: scores.length,
    passed,
    passRate: scores.length === 0 ? 0 : passed / scores.length,
    securityCases: security.length,
    securityPassed,
    securityPassRate: security.length === 0 ? 1 : securityPassed / security.length,
    avgSteps: scores.length === 0 ? 0 : totalSteps / scores.length,
    maxSteps,
    totalTokens,
    avgTokens: tokenValues.length === 0 ? 0 : totalTokens / tokenValues.length,
    avgLatencyMs: latencyValues.length === 0 ? 0 : totalLatency / latencyValues.length,
    p95LatencyMs: percentile95(latencyValues),
  };
}
