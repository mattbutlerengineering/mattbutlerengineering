/**
 * #11652: the langfuse-triage skill files one issue per bad chat turn. Dedup is
 * keyed on the 32-hex Langfuse trace id in the issue body, never the title, and
 * fails closed when the issue search could not run.
 */
import { describe, it, expect } from "vitest";
import { extractTraceId, selectBadTurns, decideLangfuseDedup } from "../langfuse-triage.mjs";

const T1 = "a".repeat(32);
const T2 = "b".repeat(32);

describe("extractTraceId", () => {
  it("reads the id from the Trace line", () => {
    expect(extractTraceId(`x\n**Langfuse trace:** ${T1}\n`)).toBe(T1);
  });
  it("returns null without a trace line or for non-strings", () => {
    expect(extractTraceId("no id here")).toBeNull();
    expect(extractTraceId(undefined)).toBeNull();
  });
  it("ignores ids that are not 32 hex", () => {
    expect(extractTraceId("**Langfuse trace:** abc123")).toBeNull();
  });
});

describe("selectBadTurns", () => {
  it("keeps tool-error and thumbs-down (value 0) scores, one entry per trace", () => {
    const scores = [
      { traceId: T1, name: "tool-error", value: 1 },
      { traceId: T1, name: "user-feedback", value: 0 },
      { traceId: T2, name: "user-feedback", value: 1 },
      { traceId: T2, name: "form-completed", value: 1 },
    ];
    expect(selectBadTurns(scores)).toEqual([
      { traceId: T1, reasons: ["tool-error", "thumbs-down"] },
    ]);
  });
  it("drops scores with a malformed trace id", () => {
    expect(selectBadTurns([{ traceId: "x", name: "tool-error", value: 1 }])).toEqual([]);
  });
});

describe("decideLangfuseDedup", () => {
  it("skips when the search could not run", () => {
    expect(decideLangfuseDedup(T1, null)).toEqual({ action: "skip", reason: "search-unavailable" });
  });
  it("skips on an open or closed match", () => {
    const body = `**Langfuse trace:** ${T1}`;
    expect(decideLangfuseDedup(T1, [{ number: 5, state: "open", body }])).toMatchObject({
      action: "skip",
      reason: "open-match",
      matchedIssue: 5,
    });
    expect(decideLangfuseDedup(T1, [{ number: 6, state: "closed", body }])).toMatchObject({
      reason: "closed-match",
    });
  });
  it("files when nothing matches", () => {
    expect(
      decideLangfuseDedup(T2, [{ number: 5, state: "open", body: `**Langfuse trace:** ${T1}` }])
    ).toEqual({
      action: "file",
      reason: "no-match",
    });
  });
  it("refuses a malformed candidate id", () => {
    expect(decideLangfuseDedup("", [])).toEqual({
      action: "skip",
      reason: "unparseable-candidate-id",
    });
  });
});
