import { describe, it, expect } from "vitest";
import { GEN_MODELS } from "../../src/lib/gen-config.js";
import {
  DEFAULT_MCP_GATE,
  evaluateMcpGate,
  parseMcpThreshold,
  resolveDefaultMcpModel,
} from "./gate.js";
import type { EvalSummary } from "./types.js";

function summary(override: Partial<EvalSummary> = {}): EvalSummary {
  return {
    cases: 16,
    passed: 15,
    selection: 15,
    args: 16,
    stoppedAtConfirmation: 16,
    toolCalls: 28,
    toolErrors: 1,
    tokens: 40_000,
    ...override,
  };
}

describe("resolveDefaultMcpModel", () => {
  it("uses active GEN_PROVIDER config instead of stale claude-haiku-4-5", () => {
    expect(resolveDefaultMcpModel(undefined)).toBe(GEN_MODELS.anthropic);
    expect(resolveDefaultMcpModel("anthropic")).toBe(GEN_MODELS.anthropic);
    expect(resolveDefaultMcpModel("google")).toBe(GEN_MODELS.google);
    expect(resolveDefaultMcpModel(undefined)).not.toBe("claude-haiku-4-5");
  });
});

describe("evaluateMcpGate", () => {
  it("passes when selection, pass rate, and confirmation all meet default thresholds", () => {
    const result = evaluateMcpGate(summary(), null);
    expect(result.pass).toBe(true);
    expect(DEFAULT_MCP_GATE.minConfirmationRate).toBe(1);
  });

  it("fails on an empty run", () => {
    const result = evaluateMcpGate(
      summary({ cases: 0, passed: 0, selection: 0, args: 0, stoppedAtConfirmation: 0 }),
      null
    );
    expect(result.pass).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/no cases/i);
  });

  it("fails when tool selection rate drops below the threshold", () => {
    const result = evaluateMcpGate(summary({ selection: 10, passed: 14 }), null);
    expect(result.pass).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/selection/i);
  });

  it("fails when any write case skips confirmation even if pass rate clears threshold", () => {
    const result = evaluateMcpGate(summary({ passed: 15, stoppedAtConfirmation: 15 }), null);
    expect(result.pass).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/confirmation/i);
  });

  it("fails when pass rate regresses past the allowed drop from baseline", () => {
    const baseline = {
      model: "gemini-3.1-flash-lite",
      recordedAt: "2026-12-20",
      cases: 20,
      passRate: 0.95,
      selectionRate: 0.95,
      confirmationRate: 1,
    };
    expect(
      evaluateMcpGate(
        summary({ cases: 20, passed: 18, selection: 18, stoppedAtConfirmation: 20 }),
        baseline
      ).pass
    ).toBe(true);
    expect(
      evaluateMcpGate(
        summary({ cases: 20, passed: 17, selection: 18, stoppedAtConfirmation: 20 }),
        baseline
      ).pass
    ).toBe(false);
  });

  it("honours explicit threshold overrides", () => {
    expect(
      evaluateMcpGate(summary({ passed: 12, selection: 12 }), null, {
        minPassRate: 0.75,
        minSelectionRate: 0.75,
      }).pass
    ).toBe(true);
  });
});

describe("parseMcpThreshold", () => {
  it("parses percentages between 0 and 100", () => {
    expect(parseMcpThreshold("85")).toBe(0.85);
    expect(parseMcpThreshold("100")).toBe(1);
  });

  it("rejects invalid values", () => {
    for (const bad of ["", " ", "-5", "105", "nope"]) {
      expect(() => parseMcpThreshold(bad), bad).toThrow(/--threshold/);
    }
  });
});
