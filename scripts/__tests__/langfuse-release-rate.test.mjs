/**
 * #11917: per-release Langfuse quality signal. Reuses `selectBadTurns` from
 * `scripts/langfuse-triage.mjs` (never a second count of the same scores) to
 * compute the tool-error and thumbs-down rate over a window of scores, and
 * decide whether a release moved either rate past its limit.
 */
import { describe, it, expect } from "vitest";
import {
  DEFAULT_THUMBS_DOWN_RATE_LIMIT,
  DEFAULT_TOOL_ERROR_RATE_LIMIT,
  computeReleaseQualitySignal,
} from "../lib/langfuse-release-rate.mjs";

const T1 = "a".repeat(32);
const T2 = "b".repeat(32);
const T3 = "c".repeat(32);
const T4 = "d".repeat(32);

describe("computeReleaseQualitySignal", () => {
  it("is not breached and rates are 0 when there are no scores", () => {
    const signal = computeReleaseQualitySignal([]);
    expect(signal).toMatchObject({
      totalTraces: 0,
      toolErrorCount: 0,
      thumbsDownCount: 0,
      toolErrorRate: 0,
      thumbsDownRate: 0,
      breached: false,
    });
  });

  it("computes rates against distinct traces, not score rows", () => {
    const scores = [
      { traceId: T1, name: "tool-error", value: 1 },
      { traceId: T1, name: "user-feedback", value: 1 }, // same trace, not a thumbs-down
      { traceId: T2, name: "user-feedback", value: 0 }, // thumbs-down
      { traceId: T3, name: "user-feedback", value: 1 },
      { traceId: T4, name: "user-feedback", value: 1 },
    ];
    const signal = computeReleaseQualitySignal(scores);
    expect(signal.totalTraces).toBe(4);
    expect(signal.toolErrorCount).toBe(1);
    expect(signal.thumbsDownCount).toBe(1);
    expect(signal.toolErrorRate).toBeCloseTo(0.25, 6);
    expect(signal.thumbsDownRate).toBeCloseTo(0.25, 6);
  });

  it("is not breached under the default limits", () => {
    const scores = [
      { traceId: T1, name: "tool-error", value: 1 },
      { traceId: T2, name: "user-feedback", value: 1 },
      { traceId: T3, name: "user-feedback", value: 1 },
      { traceId: T4, name: "user-feedback", value: 1 },
    ];
    expect(computeReleaseQualitySignal(scores).breached).toBe(false);
  });

  it("is breached when the tool-error rate exceeds its limit", () => {
    const scores = [T1, T2].map((traceId) => ({ traceId, name: "tool-error", value: 1 }));
    const signal = computeReleaseQualitySignal(scores, { toolErrorRateLimit: 0.1 });
    expect(signal.toolErrorRate).toBeCloseTo(1, 6);
    expect(signal.breached).toBe(true);
  });

  it("is breached when the thumbs-down rate exceeds its limit", () => {
    const scores = [T1, T2].map((traceId) => ({
      traceId,
      name: "user-feedback",
      value: 0,
    }));
    const signal = computeReleaseQualitySignal(scores, { thumbsDownRateLimit: 0.1 });
    expect(signal.thumbsDownRate).toBeCloseTo(1, 6);
    expect(signal.breached).toBe(true);
  });

  it("exposes its default limits so the workflow can log what it checked against", () => {
    expect(DEFAULT_TOOL_ERROR_RATE_LIMIT).toBeGreaterThan(0);
    expect(DEFAULT_TOOL_ERROR_RATE_LIMIT).toBeLessThan(1);
    expect(DEFAULT_THUMBS_DOWN_RATE_LIMIT).toBeGreaterThan(0);
    expect(DEFAULT_THUMBS_DOWN_RATE_LIMIT).toBeLessThan(1);
  });
});
