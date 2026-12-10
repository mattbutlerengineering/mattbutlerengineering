import { describe, it, expect, vi } from "vitest";
import {
  scoreFormFillTurn,
  scoreFormFillSuite,
  formatFormFillScores,
  FORM_FILL_PASS_THRESHOLD,
} from "./gen-form-fill-live-score.js";

const patchLine = (data: Record<string, string>) => ({
  type: "form_patch",
  patch: { form: "newReservation", data },
});

describe("scoreFormFillTurn", () => {
  it("is correct when the patch equals the expected one field for field", () => {
    const turn = scoreFormFillTurn([patchLine({ partySize: "6" })], { partySize: "6" });
    expect(turn.outcome).toBe("correct");
  });
  it("is wrong on a different value or an extra field", () => {
    expect(scoreFormFillTurn([patchLine({ partySize: "5" })], { partySize: "6" }).outcome).toBe(
      "wrong"
    );
    expect(
      scoreFormFillTurn([patchLine({ partySize: "6", notes: "x" })], { partySize: "6" }).outcome
    ).toBe("wrong");
  });
  it("is rejected when no patch was streamed", () => {
    expect(scoreFormFillTurn([{ type: "text", content: "Which Garcia?" }], {}).outcome).toBe(
      "rejected"
    );
  });
});

describe("scoreFormFillSuite", () => {
  const fixtures = Array.from({ length: 10 }, (_, i) => ({
    phrasing: `p${i}`,
    expected: { partySize: String(i) },
  }));

  it("counts passes out of the total with a stubbed model", async () => {
    const run = vi.fn(async (phrasing: string) => {
      const n = Number(phrasing.slice(1));
      // The stub is right for 0-7 and wrong for 8 and 9.
      return { statusCode: 200, lines: [patchLine({ partySize: String(n < 8 ? n : 99) })] };
    });
    const result = await scoreFormFillSuite("newReservation", fixtures, run, async () => {});
    expect(result).toMatchObject({ form: "newReservation", passed: 8, total: 10, inconclusive: 0 });
    expect(result.pass).toBe(true);
    expect(FORM_FILL_PASS_THRESHOLD).toBe(8);
  });

  it("reports a 429 as inconclusive, not as a fail", async () => {
    const run = vi.fn(async (phrasing: string) =>
      phrasing === "p0"
        ? { statusCode: 429, lines: [] }
        : { statusCode: 200, lines: [patchLine({ partySize: String(Number(phrasing.slice(1))) })] }
    );
    const result = await scoreFormFillSuite("walkIn", fixtures, run, async () => {});
    expect(result.inconclusive).toBe(1);
    expect(result.passed).toBe(9);
    expect(result.pass).toBe(false);
    expect(result.verdict).toBe("incomplete");
  });
});

describe("formatFormFillScores", () => {
  it("prints one pass count out of 10 per form", () => {
    const out = formatFormFillScores([
      { form: "walkIn", passed: 9, total: 10, inconclusive: 0, pass: true, verdict: "pass" },
      { form: "guest", passed: 4, total: 10, inconclusive: 2, pass: false, verdict: "incomplete" },
    ]);
    expect(out).toContain("walkIn: 9/10");
    expect(out).toContain("guest: 4/10 (2 inconclusive)");
  });
});
