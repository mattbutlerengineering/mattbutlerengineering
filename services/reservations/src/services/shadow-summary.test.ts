import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { shadowTally } from "./shadow-summary.js";

describe("shadowTally", () => {
  let info: MockInstance<typeof console.info>;
  beforeEach(() => {
    vi.useFakeTimers();
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    info.mockRestore();
  });

  const lines = (): Array<Record<string, unknown>> =>
    info.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])));

  it("emits one summary per caller per minute, not per comparison", () => {
    const t = shadowTally("assert_bookable");
    t.compared();
    t.compared();
    t.compared();
    t.mismatched();
    expect(lines()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(lines()).toEqual([
      expect.objectContaining({
        msg: "availability_pipeline_shadow_summary",
        caller: "assert_bookable",
        compared: 3,
        mismatched: 1,
      }),
    ]);
  });

  it("stays silent without traffic and resets after each summary", () => {
    const t = shadowTally("list_day");
    vi.advanceTimersByTime(120_000);
    expect(lines()).toEqual([]);
    t.compared();
    vi.advanceTimersByTime(60_000);
    t.compared();
    t.mismatched();
    vi.advanceTimersByTime(60_000);
    expect(lines().map((l) => [l.compared, l.mismatched])).toEqual([
      [1, 0],
      [1, 1],
    ]);
  });

  it("keeps callers apart", () => {
    shadowTally("list_day").compared();
    shadowTally("availability_trace").compared();
    vi.advanceTimersByTime(60_000);
    expect(
      lines()
        .map((l) => l.caller)
        .sort()
    ).toEqual(["availability_trace", "list_day"]);
  });
});
