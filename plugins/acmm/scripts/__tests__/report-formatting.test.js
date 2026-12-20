import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeReport } from "../outputs/report.js";

describe("ACMM report rendering (no [object Object] or undefined)", () => {
  it("formats grep-object detection patterns and sources without url/citation cleanly", () => {
    const dir = mkdtempSync(join(tmpdir(), "acmm-report-fmt-"));
    mkdirSync(join(dir, ".metrics-data"), { recursive: true });
    try {
      const grepCriterion = {
        id: "acmm:grep-sample",
        level: 3,
        source: "acmm",
        category: "governance",
        name: "Sample grep criterion",
        description: "Checks a file contains a pattern",
        detection: {
          type: "grep",
          pattern: { file: "CLAUDE.md", contains: "TDD" },
        },
      };
      const metaCriterion = {
        id: "meta:sample",
        level: 4,
        source: "meta",
        category: "self-tuning",
        name: "Meta sample",
        description: "Meta criterion",
        detection: { type: "path", pattern: ".claude/rules/gotchas.md" },
      };

      const outPath = writeReport(dir, {
        state: { detectedIds: ["acmm:grep-sample"], history: [] },
        criteria: [grepCriterion, metaCriterion],
        sources: [
          {
            id: "acmm",
            name: "ACMM",
            url: "https://example.com/acmm",
            citation: "Paper",
            criteria: [grepCriterion],
          },
          {
            id: "meta",
            name: "Meta Self-Improvement",
            criteria: [metaCriterion],
          },
        ],
        computation: {
          level: 3,
          levelName: "Measured",
          role: "Analyst",
          detectedByLevel: { 2: 1, 3: 1, 4: 0, 5: 0, 6: 0 },
          requiredByLevel: { 2: 1, 3: 1, 4: 1, 5: 0, 6: 0 },
          marginByLevel: { 2: 0, 3: 0, 4: -1 },
          prerequisites: { met: 1, total: 1 },
          missingForNextLevel: [metaCriterion],
          crossCutting: {
            learning: { met: 0, total: 1 },
            traceability: { met: 1, total: 1 },
          },
        },
      });

      const md = readFileSync(outPath, "utf8");
      assert.equal(
        md.includes("[object Object]"),
        false,
        "report must not contain [object Object]"
      );
      assert.equal(md.includes("(undefined)"), false, "report must not contain (undefined)");
      assert.equal(md.includes("| undefined |"), false, "report must not contain | undefined |");
      assert.match(md, /CLAUDE\.md/);
      assert.match(md, /\| Meta Self-Improvement \| 0 \| 1 \| — \|/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
