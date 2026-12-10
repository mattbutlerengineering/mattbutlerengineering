import { describe, it, expect } from "vitest";
import {
  FORM_FILL_COST_LABEL,
  createCostLogSink,
  turnCostMicroUsd,
  formatFormFillCosts,
  type FormFillTurnCost,
} from "./gen-form-fill-live-cost.js";

const costLine = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    msg: FORM_FILL_COST_LABEL,
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    ...over,
  }) + "\n";

const rates = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

describe("createCostLogSink", () => {
  it("collects only the form-fill cost lines and drains them per turn", () => {
    const sink = createCostLogSink();
    sink.stream.write(JSON.stringify({ msg: "other" }) + "\n");
    sink.stream.write(costLine());
    sink.stream.write(costLine({ outputTokens: 5 }));
    expect(sink.drain()).toHaveLength(2);
    expect(sink.drain()).toHaveLength(0);
  });
  it("handles a chunk that splits a line", () => {
    const sink = createCostLogSink();
    const line = costLine();
    sink.stream.write(line.slice(0, 20));
    sink.stream.write(line.slice(20));
    expect(sink.drain()).toHaveLength(1);
  });
});

describe("turnCostMicroUsd", () => {
  it("prices fresh input, cache reads and writes, and output", () => {
    const [line] = (() => {
      const s = createCostLogSink();
      s.stream.write(
        costLine({
          inputTokens: 1000,
          cacheReadInputTokens: 400,
          cacheCreationInputTokens: 100,
          outputTokens: 200,
        })
      );
      return s.drain();
    })();
    // fresh 500*3 + read 400*0.3 + write 100*3.75 + out 200*15 = 1500+120+375+3000
    expect(turnCostMicroUsd(line!, rates)).toBe(4995);
  });
});

describe("formatFormFillCosts", () => {
  const turn = (costMicroUsd: number | null): FormFillTurnCost => ({ costMicroUsd, filled: true });
  it("prints cost per turn and per filled form", () => {
    const out = formatFormFillCosts([
      { form: "walkIn", turns: [turn(1000), turn(3000), { costMicroUsd: 2000, filled: false }] },
    ]);
    expect(out).toContain("walkIn");
    expect(out).toContain("$0.002000 per turn");
    // 6000 micro-USD over 2 filled forms
    expect(out).toContain("$0.003000 per filled form");
  });
  it("reports a turn with no cost line as missing, never zero", () => {
    const out = formatFormFillCosts([{ form: "guest", turns: [turn(1000), turn(null)] }]);
    expect(out).toContain("1 turn(s) missing a cost line");
    expect(out).toContain("$0.001000 per turn (1 of 2 turns)");
    expect(out).not.toContain("$0.000000");
  });
  it("reports no figure when every turn is missing", () => {
    const out = formatFormFillCosts([{ form: "guest", turns: [turn(null)] }]);
    expect(out).toContain("cost missing");
  });
});
