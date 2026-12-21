import { describe, it, expect } from "vitest";
import { evaluateGate, parseThreshold, DEFAULT_GATE } from "./gate.js";
import type { EvalSummary } from "./types.js";

const s = (passRate: number, cases = 20, extra: Partial<EvalSummary> = {}): EvalSummary => ({
  cases,
  passed: Math.round(passRate * cases),
  passRate,
  securityCases: 0,
  securityPassed: 0,
  securityPassRate: 1,
  avgSteps: 1.5,
  maxSteps: 3,
  totalTokens: 20_000,
  avgTokens: 1_000,
  avgLatencyMs: 800,
  p95LatencyMs: 1_800,
  ...extra,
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
  it("requires 100% pass rate on security and confirmation cases even if overall pass rate clears threshold", () => {
    const r = evaluateGate(
      s(0.95, 40, { securityCases: 10, securityPassed: 9, securityPassRate: 0.9 }),
      null
    );
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/security/i);
  });
  it("passes when all security and confirmation cases pass", () => {
    const r = evaluateGate(
      s(0.95, 40, { securityCases: 10, securityPassed: 10, securityPassRate: 1 }),
      null
    );
    expect(r.pass).toBe(true);
  });
  it("fails when average step count exceeds the budget", () => {
    const r = evaluateGate(s(0.95, 20, { avgSteps: 5.2 }), null, { maxAvgSteps: 4 });
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/step/i);
  });
  it("leaves average token and p95 latency budgets opt-in until baselined", () => {
    expect(DEFAULT_GATE.maxAvgTokens).toBeUndefined();
    expect(DEFAULT_GATE.maxP95LatencyMs).toBeUndefined();
    expect(evaluateGate(s(0.95, 20, { avgTokens: 12_500, p95LatencyMs: 25_000 }), null).pass).toBe(
      true
    );
  });
  it("fails when average token usage exceeds an explicit budget", () => {
    const r = evaluateGate(s(0.95, 20, { avgTokens: 12_000 }), null, { maxAvgTokens: 8_000 });
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/token/i);
  });
  it("fails when p95 latency exceeds an explicit budget", () => {
    const r = evaluateGate(s(0.95, 20, { p95LatencyMs: 15_000 }), null, {
      maxP95LatencyMs: 10_000,
    });
    expect(r.pass).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/latency/i);
  });
  it("honours an explicit threshold override", () => {
    expect(evaluateGate(s(0.7), null, { minPassRate: 0.6 }).pass).toBe(true);
  });
  it("an empty run never passes", () => {
    expect(
      evaluateGate(s(0, 0, { avgSteps: 0, maxSteps: 0, totalTokens: 0, avgTokens: 0 }), null, {
        minPassRate: 0,
      }).pass
    ).toBe(false);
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
