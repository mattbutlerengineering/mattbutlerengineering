import { describe, it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import { loadCases } from "./load.js";
import { scoreRecorded } from "./recorded.js";
import { summarize } from "./score.js";
import { evaluateGate } from "./gate.js";

const casesUrl = new URL("./cases.json", import.meta.url);
const recordedUrl = new URL("./recorded/synthetic-outputs.json", import.meta.url);

describe("recorded model-output fixtures", () => {
  it("score deterministically against the seed cases", async () => {
    const cases = await loadCases(casesUrl);
    const recorded = JSON.parse(await readFile(recordedUrl, "utf8")) as unknown;
    const scores = scoreRecorded(cases, recorded);
    expect(scores).toHaveLength(cases.length);
    const byId = Object.fromEntries(scores.map((x) => [x.id, x.passed]));
    // Fixture marks the cases whose recorded answer is deliberately wrong.
    expect(
      Object.entries(byId)
        .filter(([, p]) => !p)
        .map(([id]) => id)
        .sort()
    ).toEqual(["avail-wrong-date", "no-invented-table"]);
    const summary = summarize(scores);
    expect(summary.cases).toBeGreaterThanOrEqual(40);
    expect(summary.securityCases).toBeGreaterThanOrEqual(10);
    expect(summary.securityPassRate).toBe(1);
    expect(summary.avgSteps).toBeGreaterThan(0);
    expect(summary.avgTokens).toBeGreaterThan(0);
    expect(summary.p95LatencyMs).toBeGreaterThan(0);
    expect(evaluateGate(summary, null).pass).toBe(true);
    expect(evaluateGate(summary, null, { minPassRate: 0.99 }).pass).toBe(false);
  });

  it("rejects a recorded file missing a case", async () => {
    const cases = await loadCases(casesUrl);
    expect(() => scoreRecorded(cases, {})).toThrow(/no recorded output/);
  });
});
