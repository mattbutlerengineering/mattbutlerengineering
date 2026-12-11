import { describe, it, expect } from "vitest";
import { selectAiPrs } from "../select-ai-prs.mjs";

const agentPr = (overrides = {}) => ({
  headRefName: "agent-fix-thing",
  labels: [],
  author: "someone",
  ...overrides,
});

const humanPr = (overrides = {}) => ({
  headRefName: "feature/manual-change",
  labels: [],
  author: "someone",
  ...overrides,
});

describe("selectAiPrs", () => {
  it("keeps PRs isAgentPr accepts and drops the rest", () => {
    const prs = [agentPr(), humanPr()];
    expect(selectAiPrs(prs)).toEqual([prs[0]]);
  });

  it("excludes bookkeeping PRs even on an agent branch prefix", () => {
    const prs = [agentPr({ headRefName: "automation/visual-baseline-regen" })];
    expect(selectAiPrs(prs)).toEqual([]);
  });

  it("returns an empty array for an empty input array", () => {
    expect(selectAiPrs([])).toEqual([]);
  });

  it.each([
    ["an object", { not: "an array" }],
    ["null", null],
    ["a string", "[]"],
    ["a number", 42],
    ["undefined", undefined],
  ])("throws instead of silently passing for %s", (_label, input) => {
    expect(() => selectAiPrs(input)).toThrow(/expected a JSON array of PRs/);
  });
});
