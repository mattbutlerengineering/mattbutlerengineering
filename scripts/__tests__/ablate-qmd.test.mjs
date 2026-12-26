import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TASKS,
  aggregateReplicates,
  checkArmCompliance,
  computeVerdict,
  extractMetrics,
  formatAblationMarkdown,
  gradeAnswer,
  median,
} from "../ablate-qmd.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("TASKS (#13282)", () => {
  it("defines 10 frozen tasks with unique IDs, checks, and existing expected docs under docs/", () => {
    expect(TASKS).toHaveLength(10);
    const ids = new Set();
    for (const task of TASKS) {
      expect(task.id).toMatch(/^t\d{2}-[a-z0-9-]+$/);
      expect(ids.has(task.id)).toBe(false);
      ids.add(task.id);
      expect(task.category.length).toBeGreaterThan(0);
      expect(task.prompt.length).toBeGreaterThan(20);
      expect(task.expectedDocs.length).toBeGreaterThan(0);
      expect(task.checks.length).toBeGreaterThanOrEqual(3);
      for (const doc of task.expectedDocs) {
        expect(doc.startsWith("docs/")).toBe(true);
        expect(existsSync(join(ROOT, doc)), `missing doc: ${doc}`).toBe(true);
      }
    }
  });
});

describe("gradeAnswer (#13282)", () => {
  const sampleTask = {
    id: "t00-sample",
    checks: [
      { label: "mentions foo", pattern: /\bfoo\b/i },
      { label: "mentions bar-baz", pattern: /bar-baz/i },
      { label: "cites path", pattern: /docs\/kb\/sample\.md/i },
    ],
  };

  it("passes when every check matches", () => {
    const res = gradeAnswer(sampleTask, "Found foo and bar-baz in docs/kb/sample.md.");
    expect(res).toEqual({
      passed: true,
      matched: ["mentions foo", "mentions bar-baz", "cites path"],
      missed: [],
    });
  });

  it("fails and lists missed checks on partial answer", () => {
    const res = gradeAnswer(sampleTask, "Found foo in docs/kb/sample.md.");
    expect(res).toEqual({
      passed: false,
      matched: ["mentions foo", "cites path"],
      missed: ["mentions bar-baz"],
    });
  });
});

describe("extractMetrics (#13282)", () => {
  it("parses stream-json NDJSON with tool calls and result usage", () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init", model: "claude-sonnet-5-6" }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Bash", input: { command: 'rg "foo" docs/' } },
            { type: "tool_use", name: "Read", input: { file_path: "docs/kb/sample.md" } },
          ],
        },
      }),
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        num_turns: 3,
        duration_ms: 4200,
        total_cost_usd: 0.0412,
        result: "Answer text",
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_creation_input_tokens: 2000,
          cache_read_input_tokens: 8000,
        },
      }),
    ].join("\n");

    const metrics = extractMetrics(ndjson);
    expect(metrics).toEqual({
      turns: 3,
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationTokens: 2000,
      cacheReadTokens: 8000,
      totalTokens: 10150,
      nonCacheTokens: 150,
      costUsd: 0.0412,
      durationMs: 4200,
      toolsUsed: ["Bash", "Read"],
      commandsUsed: ['rg "foo" docs/'],
      answer: "Answer text",
      isError: false,
    });
  });

  it("falls back to single JSON object format", () => {
    const json = JSON.stringify({
      type: "result",
      is_error: true,
      num_turns: 1,
      duration_ms: 500,
      total_cost_usd: 0.01,
      result: "Oops",
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    });
    const metrics = extractMetrics(json);
    expect(metrics.totalTokens).toBe(15);
    expect(metrics.nonCacheTokens).toBe(15);
    expect(metrics.isError).toBe(true);
    expect(metrics.toolsUsed).toEqual([]);
    expect(metrics.commandsUsed).toEqual([]);
  });
});

describe("checkArmCompliance (#13282)", () => {
  it("flags qmd usage in the rg arm and passes clean commands", () => {
    expect(
      checkArmCompliance("rg", [
        'rg "foo" docs/',
        "CI=1 python3 tools/factory/trace.py --root . feature:x",
      ])
    ).toEqual({
      compliant: true,
      violations: [],
    });
    const bad = checkArmCompliance("rg", ['qmd search "foo"']);
    expect(bad.compliant).toBe(false);
    expect(bad.violations).toHaveLength(1);
  });

  it("flags rg/grep/trace.py usage in the qmd arm and passes clean qmd commands", () => {
    expect(checkArmCompliance("qmd", ['qmd query "foo"', 'qmd get "docs/kb/a.md"'])).toEqual({
      compliant: true,
      violations: [],
    });
    const bad = checkArmCompliance("qmd", [
      'rg "foo" docs/',
      "grep -r bar docs/",
      "python3 tools/factory/trace.py x",
    ]);
    expect(bad.compliant).toBe(false);
    expect(bad.violations).toHaveLength(3);
  });
});

describe("median (#13282)", () => {
  it("handles empty, odd, and even arrays without mutating input", () => {
    expect(median([])).toBe(0);
    const odd = [30, 10, 20];
    expect(median(odd)).toBe(20);
    expect(odd).toEqual([30, 10, 20]);
    expect(median([40, 10, 30, 20])).toBe(25);
  });
});

describe("computeVerdict (#13282)", () => {
  const makePair = (id, rgPass, rgTok, qmdPass, qmdTok, rgTurns = 4, qmdTurns = 3) => ({
    id,
    rg: {
      passed: rgPass,
      turns: rgTurns,
      totalTokens: rgTok,
      nonCacheTokens: Math.round(rgTok / 10),
      costUsd: 0.05,
    },
    qmd: {
      passed: qmdPass,
      turns: qmdTurns,
      totalTokens: qmdTok,
      nonCacheTokens: Math.round(qmdTok / 10),
      costUsd: 0.04,
    },
  });

  it("returns ADOPT when pass rate is equal and median token reduction is exactly 20.0%", () => {
    const res = computeVerdict([makePair("t01", true, 1000, true, 800)]);
    expect(res.verdict).toBe("ADOPT");
    expect(res.medianTokenReductionPct).toBeCloseTo(20, 5);
  });

  it("returns SKIP when pass rate is equal and median token reduction is 19.9%", () => {
    const res = computeVerdict([makePair("t01", true, 1000, true, 801)]);
    expect(res.verdict).toBe("SKIP");
    expect(res.medianTokenReductionPct).toBeCloseTo(19.9, 5);
  });

  it("returns SKIP when qmd pass rate is lower even with 50% token reduction", () => {
    const res = computeVerdict([
      makePair("t01", true, 1000, true, 500),
      makePair("t02", true, 1000, false, 500),
    ]);
    expect(res.verdict).toBe("SKIP");
    expect(res.rgPassRate).toBe(1);
    expect(res.qmdPassRate).toBe(0.5);
  });

  it("returns ADOPT when qmd pass rate is higher and median token reduction is >= 20%", () => {
    const res = computeVerdict([
      makePair("t01", false, 1000, true, 750),
      makePair("t02", true, 1000, true, 750),
    ]);
    expect(res.verdict).toBe("ADOPT");
    expect(res.medianTokenReductionPct).toBeCloseTo(25, 5);
  });
});

describe("formatAblationMarkdown (#13282)", () => {
  it("renders per-task table, aggregate metrics, and verdict", () => {
    const pairs = [
      {
        id: "t01-availability-pipeline-phone",
        rg: {
          passed: true,
          turns: 3,
          totalTokens: 50000,
          nonCacheTokens: 500,
          costUsd: 0.05,
          durationMs: 4000,
          compliant: true,
        },
        qmd: {
          passed: true,
          turns: 4,
          totalTokens: 60000,
          nonCacheTokens: 600,
          costUsd: 0.06,
          durationMs: 7000,
          compliant: true,
        },
      },
    ];
    const summary = computeVerdict(pairs);
    const md = formatAblationMarkdown({
      pairs,
      summary,
      model: "claude-sonnet-5-6",
      headCommit: "830324c7d",
    });
    expect(md).toContain("t01-availability-pipeline-phone");
    expect(md).toContain("50,000");
    expect(md).toContain("60,000");
    expect(md).toContain("Verdict: **SKIP**");
  });
});

describe("aggregateReplicates (#13282)", () => {
  const pair = (
    id,
    rgPass,
    rgTok,
    qmdPass,
    qmdTok,
    rgTurns = 4,
    qmdTurns = 3,
    rgCost = 0.04,
    qmdCost = 0.05,
    rgMs = 5000,
    qmdMs = 10000
  ) => ({
    id,
    rg: {
      passed: rgPass,
      turns: rgTurns,
      totalTokens: rgTok,
      nonCacheTokens: rgTok / 10,
      costUsd: rgCost,
      durationMs: rgMs,
    },
    qmd: {
      passed: qmdPass,
      turns: qmdTurns,
      totalTokens: qmdTok,
      nonCacheTokens: qmdTok / 10,
      costUsd: qmdCost,
      durationMs: qmdMs,
    },
  });

  it("computes per-task medians, pooled verdict, per-task median reduction, and median paired delta", () => {
    const rep1 = {
      pairs: [
        pair("t01", true, 1000, true, 1200, 4, 5, 0.02, 0.03, 4000, 8000),
        pair("t02", true, 2000, true, 1800, 3, 3, 0.04, 0.05, 6000, 12000),
      ],
    };
    const rep2 = {
      pairs: [
        pair("t01", true, 1200, false, 1500, 4, 4, 0.04, 0.05, 5000, 10000),
        pair("t02", true, 2200, true, 2000, 5, 3, 0.06, 0.07, 7000, 14000),
      ],
    };

    const agg = aggregateReplicates([rep1, rep2]);
    expect(agg.replicateCount).toBe(2);
    expect(agg.perTask).toHaveLength(2);
    expect(agg.perTask[0]).toMatchObject({
      id: "t01",
      runs: 2,
      rgPassCount: 2,
      qmdPassCount: 1,
      rgMedianTokens: 1100,
      qmdMedianTokens: 1350,
      rgMedianTurns: 4,
      qmdMedianTurns: 4.5,
      rgMedianNonCacheTokens: 110,
      qmdMedianNonCacheTokens: 135,
      rgMeanCostUsd: 0.03,
      qmdMeanCostUsd: 0.04,
      rgMeanDurationMs: 4500,
      qmdMeanDurationMs: 9000,
    });
    expect(agg.perTask[1]).toMatchObject({
      id: "t02",
      runs: 2,
      rgPassCount: 2,
      qmdPassCount: 2,
      rgMedianTokens: 2100,
      qmdMedianTokens: 1900,
    });

    // Pooled pairs: rg tokens [1000, 1200, 2000, 2200] -> median 1600
    // qmd tokens [1200, 1500, 1800, 2000] -> median 1650 -> reduction -3.125%
    expect(agg.pooled.taskCount).toBe(4);
    expect(agg.pooled.rgPassCount).toBe(4);
    expect(agg.pooled.qmdPassCount).toBe(3);
    expect(agg.pooled.rgMedianTokens).toBe(1600);
    expect(agg.pooled.qmdMedianTokens).toBe(1650);
    expect(agg.pooled.medianTokenReductionPct).toBeCloseTo(-3.125, 5);
    expect(agg.pooled.verdict).toBe("SKIP");

    // Per-task medians: rg [1100, 2100] -> 1600, qmd [1350, 1900] -> 1625 -> -1.5625%
    expect(agg.pooled.perTaskMedianTokenReductionPct).toBeCloseTo(-1.5625, 5);

    // Per-pair deltas: t01 rep1=-20%, t01 rep2=-25%, t02 rep1=+10%, t02 rep2=+9.0909%
    // Sorted: [-25, -20, 9.0909, 10] -> median -5.4545%
    expect(agg.pooled.medianPairedDeltaPct).toBeCloseTo(-5.4545, 3);
  });
});
