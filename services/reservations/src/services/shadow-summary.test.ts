import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  createPrismaShadowRollupPersister,
  flushShadowTallies,
  resetShadowTallies,
  setShadowRollupPersister,
  shadowTally,
  type ShadowRollupDelta,
} from "./shadow-summary.js";

describe("shadowTally", () => {
  let info: MockInstance<typeof console.info>;
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T14:30:00.000Z"));
    resetShadowTallies();
    setShadowRollupPersister(null);
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    resetShadowTallies();
    setShadowRollupPersister(null);
    vi.useRealTimers();
    info.mockRestore();
    warn.mockRestore();
  });

  const lines = (): Array<Record<string, unknown>> =>
    info.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])));

  const warnLines = (): Array<Record<string, unknown>> =>
    warn.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])));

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
        pipeline: "pipeline_v1",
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

  it("keeps callers and pipelines apart", () => {
    shadowTally("list_day").compared();
    shadowTally("availability_trace").compared();
    shadowTally("snapshot_v2").compared();
    vi.advanceTimersByTime(60_000);
    expect(
      lines()
        .map((l) => [l.pipeline, l.caller])
        .sort()
    ).toEqual([
      ["config_v2", "snapshot_v2"],
      ["pipeline_v1", "availability_trace"],
      ["pipeline_v1", "list_day"],
    ]);
  });

  it("persists rollup deltas on flush alongside the stdout summary", async () => {
    const persisted: ShadowRollupDelta[] = [];
    setShadowRollupPersister(async (delta) => {
      persisted.push(delta);
    });

    const t = shadowTally("list_day");
    t.compared();
    t.compared();
    t.mismatched();
    shadowTally("snapshot_v2").compared();

    vi.advanceTimersByTime(60_000);
    await Promise.resolve();

    expect(persisted).toEqual([
      {
        day: "2026-12-20",
        pipeline: "pipeline_v1",
        caller: "list_day",
        compared: 2,
        mismatched: 1,
      },
      {
        day: "2026-12-20",
        pipeline: "config_v2",
        caller: "snapshot_v2",
        compared: 1,
        mismatched: 0,
      },
    ]);
    expect(warnLines()).toEqual([]);
  });

  it("isolates async DB errors on flush so they never throw or break subsequent flushes", async () => {
    let attempts = 0;
    setShadowRollupPersister(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("db connection refused");
    });

    const t = shadowTally("assert_bookable");
    t.compared();
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(warnLines()).toHaveLength(1));

    expect(warnLines()[0]).toMatchObject({
      msg: "availability_shadow_rollup_persist_failed",
      pipeline: "pipeline_v1",
      caller: "assert_bookable",
      day: "2026-12-20",
      compared: 1,
      mismatched: 0,
      message: "db connection refused",
    });

    // Subsequent traffic still flushes cleanly after an earlier DB failure
    t.compared();
    t.compared();
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(attempts).toBe(2);
    expect(lines().map((l) => l.compared)).toEqual([1, 2]);
  });

  it("isolates synchronous throws from the persister", async () => {
    setShadowRollupPersister(() => {
      throw new Error("sync boom");
    });

    shadowTally("list_day").compared();
    expect(() => vi.advanceTimersByTime(60_000)).not.toThrow();
    await vi.waitFor(() => expect(warnLines()).toHaveLength(1));
    expect(warnLines()[0]).toMatchObject({
      msg: "availability_shadow_rollup_persist_failed",
      message: "sync boom",
    });
  });

  it("flushes pending tallies immediately via flushShadowTallies", async () => {
    const persisted: ShadowRollupDelta[] = [];
    setShadowRollupPersister(async (delta) => {
      persisted.push(delta);
    });

    shadowTally("availability_trace").compared();
    await flushShadowTallies();

    expect(persisted).toEqual([
      {
        day: "2026-12-20",
        pipeline: "pipeline_v1",
        caller: "availability_trace",
        compared: 1,
        mismatched: 0,
      },
    ]);

    // Timer was cleared — advancing time does not double-flush
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(persisted).toHaveLength(1);
  });

  it("createPrismaShadowRollupPersister issues an atomic ON CONFLICT upsert", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const persist = createPrismaShadowRollupPersister({ $executeRaw: executeRaw });

    await persist({
      day: "2026-12-20",
      pipeline: "pipeline_v1",
      caller: "list_day",
      compared: 7,
      mismatched: 0,
    });

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join("?");
    expect(sql).toContain('INSERT INTO "availability_shadow_rollups"');
    expect(sql).toContain('ON CONFLICT ("day", "pipeline", "caller")');
    expect(sql).toContain("DO UPDATE SET");
    expect(values).toEqual(["2026-12-20", "pipeline_v1", "list_day", 7, 0]);
  });
});
