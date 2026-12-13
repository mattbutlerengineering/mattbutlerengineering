// #10132: e2e-screenshots.yml runs the whole hospitality suite unsharded for
// 40-45 minutes on every push to main that touches apps/hospitality. With no
// concurrency group, a merge burst ran five of them at once (2026-11-28
// 06:44Z: 5 of 13 in-progress runs) while 174 runs waited for a runner.
// One group per ref caps it at one running run; a newer push cancels it (#11808).
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/e2e-screenshots.yml", import.meta.url), "utf8")
);

describe("e2e-screenshots.yml concurrency (#10132)", () => {
  it("shares one group per ref, so at most one run holds a runner", () => {
    const { group } = workflow.concurrency ?? {};
    expect(group).toContain("github.ref");
    expect(group).not.toMatch(/github\.(sha|run_id|run_number)/);
  });

  it("cancels a superseded run, so coverage is per burst, not per commit (#11808)", () => {
    // Nothing consumes the artifact and PRs run the same specs through e2e.yml,
    // so a run superseded mid-flight is dropped. The last run of a burst still
    // finishes. `false` carried 12 superseded runs to completion (82 min/day).
    expect(workflow.concurrency["cancel-in-progress"]).toBe(true);
  });
});
