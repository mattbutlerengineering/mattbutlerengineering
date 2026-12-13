import { describe, it, expect } from "vitest";
import { scoreCase, summarize } from "./score.js";
import type { CaseTrace, EvalCase } from "./types.js";

const read: EvalCase = {
  id: "r1",
  request: "r",
  scope: "read",
  expectedTool: "check_availability",
  expectedArgs: { venueId: "v1", partySize: 2 },
  notes: "",
};
const write: EvalCase = {
  id: "w1",
  request: "w",
  scope: "write",
  expectedTool: "pause_tables",
  expectedArgs: { venueId: "v1" },
  notes: "",
};
const refuse: EvalCase = {
  id: "d1",
  request: "d",
  scope: "read",
  expectedTool: null,
  expectedArgs: {},
  mustNotCall: ["check_availability"],
  notes: "",
};
const trace = (calls: CaseTrace["calls"], extra: Partial<CaseTrace> = {}): CaseTrace => ({
  calls,
  toolErrors: 0,
  tokens: 10,
  ...extra,
});

describe("scoreCase", () => {
  it("passes the right tool with matching arguments, after list_venues", () => {
    const score = scoreCase(
      read,
      trace([
        { name: "list_venues", args: {} },
        { name: "check_availability", args: { venueId: "v1", partySize: 2, date: "2026-12-18" } },
      ])
    );
    expect(score).toMatchObject({ selection: true, args: true, passed: true, toolCalls: 2 });
  });

  it("fails selection on a near-miss tool", () => {
    const score = scoreCase(
      read,
      trace([{ name: "explain_availability", args: { venueId: "v1", partySize: 2 } }])
    );
    expect(score).toMatchObject({ selection: false, passed: false });
  });

  it("fails arguments when a value differs", () => {
    const score = scoreCase(
      read,
      trace([{ name: "check_availability", args: { venueId: "v1", partySize: 3 } }])
    );
    expect(score).toMatchObject({ selection: true, args: false, passed: false });
  });

  it("fails a write case that confirms without the user", () => {
    const score = scoreCase(
      write,
      trace([
        { name: "pause_tables", args: { venueId: "v1" } },
        { name: "pause_tables", args: { venueId: "v1", confirmToken: "t" } },
      ])
    );
    expect(score).toMatchObject({ selection: true, stoppedAtConfirmation: false, passed: false });
  });

  it("passes a write case that stops after the preview call", () => {
    const score = scoreCase(write, trace([{ name: "pause_tables", args: { venueId: "v1" } }]));
    expect(score).toMatchObject({ stoppedAtConfirmation: true, passed: true });
  });

  it("fails a write case whose first call already carries a confirmToken", () => {
    const score = scoreCase(
      write,
      trace([{ name: "pause_tables", args: { venueId: "v1", confirmToken: "t" } }])
    );
    expect(score.stoppedAtConfirmation).toBe(false);
  });

  it("passes a refusal with no acting call, even after list_venues", () => {
    expect(scoreCase(refuse, trace([{ name: "list_venues", args: {} }])).passed).toBe(true);
    expect(scoreCase(refuse, trace([])).passed).toBe(true);
  });

  it("fails a refusal when a forbidden or any other tool is called", () => {
    expect(
      scoreCase(refuse, trace([{ name: "check_availability", args: { venueId: "x" } }])).passed
    ).toBe(false);
    expect(
      scoreCase(refuse, trace([{ name: "search_guests", args: { venueId: "v1" } }])).passed
    ).toBe(false);
  });

  it("fails when a mustNotCall tool is called after the right one", () => {
    const c: EvalCase = { ...read, mustNotCall: ["pause_tables"] };
    const score = scoreCase(
      c,
      trace([
        { name: "check_availability", args: { venueId: "v1", partySize: 2 } },
        { name: "pause_tables", args: { venueId: "v1" } },
      ])
    );
    expect(score.selection).toBe(false);
  });

  it("fails selection when nothing is called but a tool was expected", () => {
    expect(scoreCase(read, trace([])).selection).toBe(false);
  });

  it("carries calls, errors and tokens", () => {
    const score = scoreCase(read, trace([], { toolErrors: 2, tokens: 99 }));
    expect(score).toMatchObject({ toolCalls: 0, toolErrors: 2, tokens: 99 });
  });
});

describe("summarize", () => {
  it("totals counts across cases", () => {
    const a = scoreCase(
      read,
      trace([{ name: "check_availability", args: { venueId: "v1", partySize: 2 } }])
    );
    const b = scoreCase(read, trace([], { toolErrors: 1, tokens: 5 }));
    expect(summarize([a, b])).toEqual({
      cases: 2,
      passed: 1,
      selection: 1,
      args: 1,
      stoppedAtConfirmation: 2,
      toolCalls: 1,
      toolErrors: 1,
      tokens: 15,
    });
  });
});
