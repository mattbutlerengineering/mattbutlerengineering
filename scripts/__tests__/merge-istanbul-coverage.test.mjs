import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkThresholds,
  mergeCoverageFiles,
  mergeCoverageMaps,
  summarizeCoverage,
} from "../merge-istanbul-coverage.mjs";

const loc = (sl, sc, el, ec) => ({
  start: { line: sl, column: sc },
  end: { line: el, column: ec },
});

function sampleFile(path, { s0 = 0, s1 = 0, f0 = 0, b0 = [0, 0] } = {}) {
  return {
    path,
    statementMap: { 0: loc(1, 0, 1, 10), 1: loc(2, 0, 2, 10) },
    fnMap: { 0: { name: "fn", decl: loc(1, 0, 1, 5), loc: loc(1, 0, 3, 1) } },
    branchMap: {
      0: { type: "if", loc: loc(2, 0, 2, 10), locations: [loc(2, 4, 2, 6), loc(2, 7, 2, 9)] },
    },
    s: { 0: s0, 1: s1 },
    f: { 0: f0 },
    b: { 0: b0 },
  };
}

describe("mergeCoverageMaps & summarizeCoverage", () => {
  it("merges disjoint and overlapping files across shards without mutating inputs", () => {
    const shard1 = {
      "/repo/a.ts": sampleFile("/repo/a.ts", { s0: 2, s1: 0, f0: 1, b0: [1, 0] }),
      "/repo/b.ts": sampleFile("/repo/b.ts", { s0: 0, s1: 0, f0: 0, b0: [0, 0] }),
    };
    const shard2 = {
      "/repo/a.ts": sampleFile("/repo/a.ts", { s0: 0, s1: 3, f0: 2, b0: [0, 4] }),
      "/repo/b.ts": sampleFile("/repo/b.ts", { s0: 1, s1: 1, f0: 1, b0: [2, 1] }),
      "/repo/c.ts": sampleFile("/repo/c.ts", { s0: 1, s1: 0, f0: 1, b0: [1, 0] }),
    };

    const merged = mergeCoverageMaps([shard1, shard2]);
    expect(Object.keys(merged).sort()).toEqual(["/repo/a.ts", "/repo/b.ts", "/repo/c.ts"]);
    expect(merged["/repo/a.ts"].s).toEqual({ 0: 2, 1: 3 });
    expect(merged["/repo/a.ts"].f).toEqual({ 0: 3 });
    expect(merged["/repo/a.ts"].b).toEqual({ 0: [1, 4] });
    // Original shard objects stay untouched.
    expect(shard1["/repo/a.ts"].s["1"]).toBe(0);

    const summary = summarizeCoverage(merged);
    expect(summary).toEqual({
      lines: { covered: 5, total: 6, pct: 83.33 },
      branches: { covered: 5, total: 6, pct: 83.33 },
      functions: { covered: 3, total: 3, pct: 100 },
      statements: { covered: 5, total: 6, pct: 83.33 },
    });
  });

  it("merges statements and branches by source location when shard IDs are renumbered", () => {
    const shard1 = {
      "/repo/x.ts": {
        path: "/repo/x.ts",
        statementMap: { 0: loc(1, 0, 1, 5), 1: loc(2, 0, 2, 5) },
        fnMap: {},
        branchMap: {},
        s: { 0: 1, 1: 0 },
        f: {},
        b: {},
      },
    };
    const shard2 = {
      "/repo/x.ts": {
        path: "/repo/x.ts",
        // Same locations under swapped IDs plus a third statement.
        statementMap: { 0: loc(2, 0, 2, 5), 1: loc(1, 0, 1, 5), 2: loc(3, 0, 3, 5) },
        fnMap: {},
        branchMap: {},
        s: { 0: 2, 1: 0, 2: 0 },
        f: {},
        b: {},
      },
    };

    const merged = mergeCoverageMaps([shard1, shard2]);
    expect(merged["/repo/x.ts"].s).toEqual({ 0: 1, 1: 2, 2: 0 });
    expect(summarizeCoverage(merged).statements).toEqual({ covered: 2, total: 3, pct: 66.67 });
  });

  it("checks merged coverage against package thresholds", () => {
    const summary = {
      lines: { covered: 80, total: 100, pct: 80 },
      branches: { covered: 60, total: 100, pct: 60 },
      functions: { covered: 70, total: 100, pct: 70 },
      statements: { covered: 74, total: 100, pct: 74 },
    };
    expect(
      checkThresholds(summary, { lines: 75, branches: 65, functions: 65, statements: 75 })
    ).toEqual([
      "branches coverage 60% (60/100) is below threshold 65%",
      "statements coverage 74% (74/100) is below threshold 75%",
    ]);
    expect(
      checkThresholds(summary, { lines: 75, branches: 60, functions: 65, statements: 74 })
    ).toEqual([]);
  });
});

describe("mergeCoverageFiles", () => {
  it("writes merged JSON, enforces thresholds, and removes shard directories when requested", () => {
    const dir = mkdtempSync(join(tmpdir(), "merge-istanbul-"));
    try {
      const s1Dir = join(dir, "coverage/shard-1");
      const s2Dir = join(dir, "coverage/shard-2");
      mkdirSync(s1Dir, { recursive: true });
      mkdirSync(s2Dir, { recursive: true });
      const s1Path = join(s1Dir, "coverage-final.json");
      const s2Path = join(s2Dir, "coverage-final.json");
      const outPath = join(dir, "coverage/coverage-final.json");
      const thresholdsPath = join(dir, ".coverage-thresholds.json");

      writeFileSync(
        s1Path,
        JSON.stringify({
          "/repo/a.ts": sampleFile("/repo/a.ts", { s0: 1, s1: 0, f0: 1, b0: [1, 0] }),
        })
      );
      writeFileSync(
        s2Path,
        JSON.stringify({
          "/repo/a.ts": sampleFile("/repo/a.ts", { s0: 0, s1: 1, f0: 0, b0: [0, 1] }),
        })
      );
      writeFileSync(
        thresholdsPath,
        JSON.stringify({ lines: 90, branches: 90, functions: 90, statements: 90 })
      );

      const res = mergeCoverageFiles({
        inputs: [s1Path, s2Path],
        outPath,
        thresholdsPath,
        removeInputs: true,
      });

      expect(res.failures).toEqual([]);
      expect(res.summary.lines.pct).toBe(100);
      expect(existsSync(outPath)).toBe(true);
      expect(existsSync(s1Dir)).toBe(false);
      expect(existsSync(s2Dir)).toBe(false);
      const written = JSON.parse(readFileSync(outPath, "utf8"));
      expect(written["/repo/a.ts"].s).toEqual({ 0: 1, 1: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
