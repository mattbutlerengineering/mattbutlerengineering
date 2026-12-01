import { PROPOSE_PATCH_TOOL } from "./gen-onboarding-tools.js";

/**
 * Scoring for the #9381 kill test (#9473). Pure: it reads the ndjson lines one
 * `POST /api/gen/onboarding` turn streamed and grades them against the fixture.
 * The rule is in docs/features/chat-first-hospitality/kill-test.md.
 */

export type KillTestOutcome = "correct" | "wrong" | "rejected";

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
  readonly total: number;
  readonly decision: "pass" | "kill";
} {
  if (outcomes.length !== TURNS) {
    throw new Error(`kill test needs ${TURNS} turns, got ${outcomes.length}`);
  }
  const failures = outcomes.filter((o) => o !== "correct").length;
  return { failures, total: TURNS, decision: failures > MAX_FAILURES ? "kill" : "pass" };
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
