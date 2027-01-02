import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";

// Load the actual Vitest config without pulling it into the app's src-only TS project.
const configPath = fileURLToPath(new URL("../../vitest.config.ts", import.meta.url));
const { default: config } = await import(configPath);

/**
 * Vitest's default worker budget is `availableParallelism() - 1`, which is 3 on the 4-vCPU
 * `ubuntu-latest` runner. At 3 the dom project's 451 jsdom files overlap barely at all —
 * measured on a 4-vCPU box, the summed per-file durations (406.3s) came to 1.11x the wall
 * (367.3s), and `Test (Node 22, hospitality)`'s own CI log reads the same 1.02x (534.5s of
 * file time against a 521.8s run). The workers spend that time waiting on the main process
 * for transforms, not on a core, so oversubscribing recovers it: A/B/A/B on one box, same
 * commit, all 714 files green in every cell, read default 371/370s against 323/327s here
 * (-12.3%, non-overlapping).
 *
 * `maxWorkers` is a per-project option, and `splitByDom` spreads the preset's shared `test`
 * block into every project, so this one line sets it on both `dom` and `node`. They must
 * agree: vitest throws when two projects in the same `sequence.groupOrder` carry different
 * `maxWorkers`. Nothing is skipped or loosened — the same 9,773 assertions run (#10009).
 */
describe("hospitality runner budgets", () => {
  it("bounds VM worker growth across the full suite on a 15 GB runner", () => {
    expect(config.test?.vmMemoryLimit).toBe("1500MB");
  });

  it("sets maxWorkers above vitest's default budget for a 4-vCPU runner", () => {
    const projects = config.test?.projects ?? [];
    expect(projects.length).toBeGreaterThan(0);
    for (const project of projects) {
      expect(project).toMatchObject({ test: { maxWorkers: 6 } });
    }
  });
});
