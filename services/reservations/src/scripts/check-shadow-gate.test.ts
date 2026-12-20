import { describe, expect, it, vi } from "vitest";

vi.mock("../services/database.js", () => ({ db: { prisma: {} } }));

const { computeSinceDay, evaluateShadowGate, parseArgs, runCheckShadowGate } =
  await import("./check-shadow-gate.js");

describe("computeSinceDay", () => {
  it("computes inclusive UTC start day for a window", () => {
    expect(computeSinceDay("2026-12-20", 1)).toBe("2026-12-20");
    expect(computeSinceDay("2026-12-20", 2)).toBe("2026-12-19");
    expect(computeSinceDay("2026-12-20", 14)).toBe("2026-12-07");
  });
});

describe("parseArgs", () => {
  it("defaults to pipeline_v1 with 14 days", () => {
    expect(parseArgs([], "2026-12-20")).toEqual({
      pipeline: "pipeline_v1",
      days: 14,
      asOfDay: "2026-12-20",
    });
  });

  it("defaults config_v2 to 2 days", () => {
    expect(parseArgs(["--pipeline", "config_v2"], "2026-12-20")).toEqual({
      pipeline: "config_v2",
      days: 2,
      asOfDay: "2026-12-20",
    });
  });

  it("accepts explicit --days and --as-of overrides", () => {
    expect(
      parseArgs(["--pipeline", "pipeline_v1", "--days", "7", "--as-of", "2026-12-15"], "2026-12-20")
    ).toEqual({
      pipeline: "pipeline_v1",
      days: 7,
      asOfDay: "2026-12-15",
    });
  });

  it("rejects unknown pipelines and invalid day counts", () => {
    expect(() => parseArgs(["--pipeline", "bogus"], "2026-12-20")).toThrow(/pipeline/i);
    expect(() => parseArgs(["--days", "0"], "2026-12-20")).toThrow(/days/i);
    expect(() => parseArgs(["--as-of", "not-a-date"], "2026-12-20")).toThrow(/as-of/i);
  });
});

describe("evaluateShadowGate", () => {
  it("fails when any required caller is missing from the rollup rows", () => {
    const report = evaluateShadowGate(
      [
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 50,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "assert_bookable",
          compared: 20,
          mismatched: 0,
        },
      ],
      { pipeline: "pipeline_v1", days: 14, asOfDay: "2026-12-20" }
    );

    expect(report.pass).toBe(false);
    expect(report.callers).toEqual([
      { caller: "assert_bookable", compared: 20, mismatched: 0, daysObserved: 1, pass: true },
      { caller: "availability_trace", compared: 0, mismatched: 0, daysObserved: 0, pass: false },
      { caller: "list_day", compared: 50, mismatched: 0, daysObserved: 1, pass: true },
    ]);
  });

  it("fails when any caller has mismatched > 0", () => {
    const report = evaluateShadowGate(
      [
        {
          day: "2026-12-19",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 100,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 80,
          mismatched: 1,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "assert_bookable",
          compared: 10,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "availability_trace",
          compared: 5,
          mismatched: 0,
        },
      ],
      { pipeline: "pipeline_v1", days: 14, asOfDay: "2026-12-20" }
    );

    expect(report.pass).toBe(false);
    expect(report.callers.find((c) => c.caller === "list_day")).toEqual({
      caller: "list_day",
      compared: 180,
      mismatched: 1,
      daysObserved: 2,
      pass: false,
    });
  });

  it("passes when all 3 pipeline_v1 callers have compared > 0 and mismatched === 0", () => {
    const report = evaluateShadowGate(
      [
        // Outside window (older than 14 days from 2026-12-20 -> sinceDay is 2026-12-07) — ignored
        {
          day: "2026-12-06",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 999,
          mismatched: 5,
        },
        // Different pipeline — ignored
        {
          day: "2026-12-20",
          pipeline: "config_v2",
          caller: "snapshot_v2",
          compared: 50,
          mismatched: 3,
        },
        // Valid rows inside window
        {
          day: "2026-12-07",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 12,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "list_day",
          compared: 30,
          mismatched: 0,
        },
        {
          day: "2026-12-19",
          pipeline: "pipeline_v1",
          caller: "assert_bookable",
          compared: 8,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "pipeline_v1",
          caller: "availability_trace",
          compared: 4,
          mismatched: 0,
        },
      ],
      { pipeline: "pipeline_v1", days: 14, asOfDay: "2026-12-20" }
    );

    expect(report).toEqual({
      pipeline: "pipeline_v1",
      windowDays: 14,
      sinceDay: "2026-12-07",
      asOfDay: "2026-12-20",
      pass: true,
      callers: [
        { caller: "assert_bookable", compared: 8, mismatched: 0, daysObserved: 1, pass: true },
        { caller: "availability_trace", compared: 4, mismatched: 0, daysObserved: 1, pass: true },
        { caller: "list_day", compared: 42, mismatched: 0, daysObserved: 2, pass: true },
      ],
    });
  });

  it("evaluates config_v2 gate against snapshot_v2 over its 2-day window", () => {
    const report = evaluateShadowGate(
      [
        {
          day: "2026-12-19",
          pipeline: "config_v2",
          caller: "snapshot_v2",
          compared: 15,
          mismatched: 0,
        },
        {
          day: "2026-12-20",
          pipeline: "config_v2",
          caller: "snapshot_v2",
          compared: 25,
          mismatched: 0,
        },
      ],
      { pipeline: "config_v2", days: 2, asOfDay: "2026-12-20" }
    );

    expect(report).toEqual({
      pipeline: "config_v2",
      windowDays: 2,
      sinceDay: "2026-12-19",
      asOfDay: "2026-12-20",
      pass: true,
      callers: [
        { caller: "snapshot_v2", compared: 40, mismatched: 0, daysObserved: 2, pass: true },
      ],
    });
  });
});

describe("runCheckShadowGate", () => {
  it("queries availabilityShadowRollup for the requested pipeline and date range", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        day: "2026-12-20",
        pipeline: "config_v2",
        caller: "snapshot_v2",
        compared: 12,
        mismatched: 0,
      },
    ]);

    const report = await runCheckShadowGate(
      { availabilityShadowRollup: { findMany } },
      { pipeline: "config_v2", days: 2, asOfDay: "2026-12-20" }
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        pipeline: "config_v2",
        day: { gte: "2026-12-19", lte: "2026-12-20" },
      },
      orderBy: [{ day: "asc" }, { caller: "asc" }],
    });
    expect(report.pass).toBe(true);
  });
});
