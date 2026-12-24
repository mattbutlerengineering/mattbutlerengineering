import { describe, it, expect } from "vitest";
import { agentRunReducer, initialRun, RUN_FRAMES, PROPOSAL, type AgentRun } from "./agent-run.js";

const proceed = (run: AgentRun) => agentRunReducer(run, { type: "proceed" });
const finish = () =>
  RUN_FRAMES.reduce((run) => agentRunReducer(run, { type: "advance" }), proceed(initialRun));
const proposed = Object.fromEntries(PROPOSAL.map((f) => [f.field, f.value]));

describe("agentRunReducer", () => {
  it("requires at least one worker and one timeout minute", () => {
    const workers = PROPOSAL.find((f) => f.field === "workers");
    const timeout = PROPOSAL.find((f) => f.field === "timeout");
    expect(workers?.min).toBe(1);
    expect(timeout?.min).toBe(1);
  });

  it("does not run before Proceed", () => {
    expect(agentRunReducer(initialRun, { type: "advance" })).toBe(initialRun);
  });

  it("shows one failed step on the way and ends at review with every step done", () => {
    expect(RUN_FRAMES.some((steps) => steps.some((s) => s.status === "failed"))).toBe(true);
    expect(RUN_FRAMES.at(-1)?.every((s) => s.status === "done")).toBe(true);
    expect(finish().stage).toBe("review");
  });

  it("saves nothing until Apply", () => {
    expect(finish().settings).toEqual(initialRun.settings);
  });

  it("applies the reviewed values and undo restores the earlier ones", () => {
    const applied = agentRunReducer(finish(), {
      type: "apply",
      values: proposed,
      until: "2030-01-01T00:00:00Z",
    });
    expect(applied.stage).toBe("applied");
    expect(applied.settings).toEqual(proposed);
    expect(agentRunReducer(applied, { type: "undo" }).settings).toEqual(initialRun.settings);
  });

  it("ignores Apply outside review, cancels from the plan and restarts", () => {
    expect(agentRunReducer(initialRun, { type: "apply", values: proposed, until: "x" })).toBe(
      initialRun
    );
    expect(agentRunReducer(initialRun, { type: "cancel" }).stage).toBe("cancelled");
    expect(agentRunReducer(finish(), { type: "restart" })).toEqual(initialRun);
  });
});
