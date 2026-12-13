import { describe, it, expect } from "vitest";
import { evaluateGate, parseThreshold, DEFAULT_GATE } from "./gate.js";

const s = (passRate: number, cases = 20) => ({
  cases,
  passed: Math.round(passRate * cases),
  passRate,
});

describe("evaluateGate", () => {
  it("passes at or above the threshold with no baseline", () => {
    expect(evaluateGate(s(0.9), null).pass).toBe(true);
    expect(evaluateGate(s(DEFAULT_GATE.minPassRate), null).pass).toBe(true);
  });
  it("fails below the threshold", () => {
    const r = evaluateGate(s(0.5), null);
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/threshold/);
  });
  it("fails when the pass rate drops more than the allowed amount from the baseline", () => {
    const base = { model: "m", recordedAt: "d", passRate: 1, cases: 20 };
    expect(evaluateGate(s(0.9), base).pass).toBe(false);
    expect(evaluateGate(s(0.95), base).pass).toBe(true);
  });
  it("honours an explicit threshold override", () => {
    expect(evaluateGate(s(0.7), null, { minPassRate: 0.6 }).pass).toBe(true);
  });
  it("an empty run never passes", () => {
    expect(evaluateGate({ cases: 0, passed: 0, passRate: 0 }, null, { minPassRate: 0 }).pass).toBe(
      false
    );
  });
});

describe("parseThreshold", () => {
  it("turns a percent into a fraction", () => {
    expect(parseThreshold("85")).toBe(0.85);
    expect(parseThreshold("0")).toBe(0);
  });
  it("rejects non-numeric, empty and out-of-range values", () => {
    for (const bad of ["abc", "", " ", "-1", "101", "NaN"]) {
      expect(() => parseThreshold(bad), bad).toThrow(/--threshold/);
    }
  });
});
