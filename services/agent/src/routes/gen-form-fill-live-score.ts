import { runKillTestTurn, type KillTestTurn } from "./gen-onboarding-kill-test.js";

/**
 * Scoring for the live-model form-fill run (#10775, #11644). Pure: it grades the ndjson lines one
 * `POST /api/gen/form-fill` turn streamed against a fixture's expected patch. A rate-limited turn
 * is `inconclusive` (never a fail), reusing the kill test's wait and retry.
 */

/** PRD success criterion 2: at least 8 of the 10 phrasings must produce their expected values. */
export const FORM_FILL_PASS_THRESHOLD = 8;

type Sleep = (ms: number) => Promise<void>;
type TurnReply = { readonly statusCode: number; readonly lines: readonly unknown[] };

export interface FormFillFixture {
  readonly phrasing: string;
  readonly expected: Readonly<Record<string, string>>;
}

export interface FormFillScore {
  readonly form: string;
  readonly passed: number;
  readonly total: number;
  readonly inconclusive: number;
  readonly pass: boolean;
  /** `incomplete` while any turn was rate limited: the run says nothing until rerun. */
  readonly verdict: "pass" | "fail" | "incomplete";
}

function streamedPatch(lines: readonly unknown[]): Record<string, string> | null {
  for (const line of lines) {
    const l = line as { type?: unknown; patch?: { data?: Record<string, string> } } | null;
    if (l?.type === "form_patch" && l.patch?.data) return l.patch.data;
  }
  return null;
}

export function scoreFormFillTurn(
  lines: readonly unknown[],
  expected: Readonly<Record<string, string>>
): KillTestTurn {
  const got = streamedPatch(lines);
  if (!got) return { outcome: "rejected", proposed: null, note: "no patch streamed" };
  const same =
    Object.keys(got).length === Object.keys(expected).length &&
    Object.entries(expected).every(([field, value]) => got[field] === value);
  return { outcome: same ? "correct" : "wrong", proposed: got, note: "" };
}

/** Runs every fixture through `run` (one model turn each) and counts the matches. */
export async function scoreFormFillSuite(
  form: string,
  fixtures: readonly FormFillFixture[],
  run: (phrasing: string) => Promise<TurnReply>,
  sleep?: Sleep,
  pace: () => Promise<void> = async () => {}
): Promise<FormFillScore> {
  const turns: KillTestTurn[] = [];
  for (const { phrasing, expected } of fixtures) {
    await pace();
    turns.push(
      await runKillTestTurn(
        () => run(phrasing),
        (lines) => scoreFormFillTurn(lines, expected),
        sleep
      )
    );
  }
  const passed = turns.filter((t) => t.outcome === "correct").length;
  const inconclusive = turns.filter((t) => t.outcome === "inconclusive").length;
  const pass = passed >= FORM_FILL_PASS_THRESHOLD && inconclusive === 0;
  return {
    form,
    passed,
    total: fixtures.length,
    inconclusive,
    pass,
    verdict: inconclusive > 0 ? "incomplete" : pass ? "pass" : "fail",
  };
}

export function formatFormFillScores(scores: readonly FormFillScore[]): string {
  return scores
    .map((s) => {
      const rate = s.inconclusive > 0 ? ` (${s.inconclusive} inconclusive)` : "";
      return `${s.form}: ${s.passed}/${s.total}${rate} ${s.verdict}`;
    })
    .join("\n");
}
