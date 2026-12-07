import { PROPOSE_PATCH_TOOL } from "./gen-onboarding-tools.js";

/**
 * Scoring for the #9381 kill test (#9473). Pure: it reads the ndjson lines one
 * `POST /api/gen/onboarding` turn streamed and grades them against the fixture.
 * The rule is in docs/features/chat-first-hospitality/kill-test.md.
 */

/** `inconclusive`: the model was rate limited on every try, so the turn says nothing about the patch. */
export type KillTestOutcome = "correct" | "wrong" | "rejected" | "inconclusive";

export interface KillTestExpected {
  readonly ianaTimezone: string;
  readonly currencyCode?: string;
}

export interface KillTestTurn {
  readonly outcome: KillTestOutcome;
  readonly proposed: Readonly<Record<string, string>> | null;
  readonly note: string;
}

const MAX_FAILURES = 2;
const TURNS = 10;
const DAY_MS = 86_400_000;
const SAMPLE_YEAR_START = Date.UTC(2026, 0, 1);

function utcOffset(timeZone: string, at: number): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" });
  return parts.formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
}

/** True when two zones show the same UTC offset all year (every 3 days of 2026). */
export function sameZoneRules(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    for (let day = 0; day < 366; day += 3) {
      const at = SAMPLE_YEAR_START + day * DAY_MS;
      if (utcOffset(a, at) !== utcOffset(b, at)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function lastPatch(lines: readonly unknown[]): Readonly<Record<string, string>> | null {
  const patches = lines
    .map(asRecord)
    .filter((l) => l?.type === "onboarding_patch")
    .map((l) => asRecord(asRecord(l?.patch)?.data));
  return (patches.at(-1) as Record<string, string> | null | undefined) ?? null;
}

export function scoreKillTestTurn(
  lines: readonly unknown[],
  expected: KillTestExpected,
  ambiguous: boolean
): KillTestTurn {
  const records = lines.map(asRecord);
  if (records.some((l) => l !== null && "$genError" in l)) {
    return { outcome: "rejected", proposed: null, note: "generation failed" };
  }
  const proposed = lastPatch(lines);
  if (proposed) {
    const zone = proposed.ianaTimezone;
    const ok = typeof zone === "string" && sameZoneRules(zone, expected.ianaTimezone);
    return { outcome: ok ? "correct" : "wrong", proposed, note: "" };
  }
  if (records.some((l) => l?.type === "tool_status" && l.tool === PROPOSE_PATCH_TOOL)) {
    return { outcome: "rejected", proposed: null, note: "tool call refused by validation" };
  }
  return ambiguous
    ? { outcome: "correct", proposed: null, note: "asked a follow-up" }
    : { outcome: "wrong", proposed: null, note: "asked instead of patching a plain city" };
}

export function killTestDecision(outcomes: readonly KillTestOutcome[]): {
  readonly failures: number;
  readonly inconclusive: number;
  readonly total: number;
  readonly decision: "pass" | "kill" | "incomplete";
} {
  if (outcomes.length !== TURNS) {
    throw new Error(`kill test needs ${TURNS} turns, got ${outcomes.length}`);
  }
  const failures = outcomes.filter((o) => o === "wrong" || o === "rejected").length;
  const inconclusive = outcomes.filter((o) => o === "inconclusive").length;
  // A rate-limited turn is not a wrong patch: never kill on a run that has one.
  const decision = inconclusive > 0 ? "incomplete" : failures > MAX_FAILURES ? "kill" : "pass";
  return { failures, inconclusive, total: TURNS, decision };
}

/** Free Gemini tier: 15 requests a minute, and one turn can make several calls (#11128). */
const DEFAULT_MIN_INTERVAL_MS = 8000;
const RATE_LIMIT_RETRY_MS = 45_000;
const RATE_LIMIT_RETRIES = 3;
/** The route's reply for an upstream 429, 503 or 529 (gen-route-factory.ts). */
const BUSY_REPLY = /assistant is busy right now/i;

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `KILL_TEST_MIN_INTERVAL_MS`, or 8000 when it is unset, not a number or negative. */
export function minIntervalMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.KILL_TEST_MIN_INTERVAL_MS;
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MIN_INTERVAL_MS;
}

/** Returns `wait()`: resolves once `intervalMs` has passed since the last call returned. */
export function createPacer(intervalMs: number, sleep: Sleep = realSleep): () => Promise<void> {
  let last: number | null = null;
  return async () => {
    if (last !== null) {
      const remaining = intervalMs - (Date.now() - last);
      if (remaining > 0) await sleep(remaining);
    }
    last = Date.now();
  };
}

export function isRateLimited(statusCode: number, lines: readonly unknown[]): boolean {
  if (statusCode === 429) return true;
  return lines.some((l) => {
    const err = asRecord(l)?.$genError;
    return typeof err === "string" && BUSY_REPLY.test(err);
  });
}

/**
 * Runs one turn. A rate-limited reply is waited out and retried up to three
 * times, then recorded as `inconclusive`; it is never scored. The route hides
 * the upstream `retryDelay`, so the wait is a fixed 45 s.
 */
export async function runKillTestTurn(
  attempt: () => Promise<{ readonly statusCode: number; readonly lines: readonly unknown[] }>,
  score: (lines: readonly unknown[]) => KillTestTurn,
  sleep: Sleep = realSleep
): Promise<KillTestTurn> {
  for (let retry = 0; retry <= RATE_LIMIT_RETRIES; retry++) {
    const { statusCode, lines } = await attempt();
    if (!isRateLimited(statusCode, lines)) return score(lines);
    if (retry < RATE_LIMIT_RETRIES) await sleep(RATE_LIMIT_RETRY_MS);
  }
  return {
    outcome: "inconclusive",
    proposed: null,
    note: `rate limited after ${RATE_LIMIT_RETRIES} retries, rerun`,
  };
}

function describePatch(
  patch: { readonly ianaTimezone?: string; readonly currencyCode?: string } | null
): string {
  if (!patch) return "(none)";
  return [patch.ianaTimezone, patch.currencyCode].filter((v) => v).join(", ");
}

export function formatKillTestTable(
  rows: ReadonlyArray<{
    readonly phrasing: string;
    readonly expected: KillTestExpected;
    readonly turn: KillTestTurn;
  }>
): string {
  const body = rows.map(({ phrasing, expected, turn }, i) => {
    const outcome = turn.note ? `${turn.outcome} (${turn.note})` : turn.outcome;
    const cells = [String(i + 1), phrasing, describePatch(expected), describePatch(turn.proposed)];
    return `| ${[...cells, outcome].join(" | ")} |`;
  });
  return [
    "| # | Phrasing | Expected | Proposed patch | Outcome |",
    "| --- | --- | --- | --- | --- |",
    ...body,
  ].join("\n");
}
