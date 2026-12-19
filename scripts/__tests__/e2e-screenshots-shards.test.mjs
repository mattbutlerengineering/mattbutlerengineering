import { describe, it, expect } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

/**
 * e2e-screenshots.yml ran 973 tests on one runner for 23.1 minutes (#12753), so
 * it is two isolated shards whose uploads are merged back into the single
 * `e2e-screenshots` artifact. The real Playwright split (497 / 479 tests, the
 * unsharded 975 plus one `setup` test per extra shard) is measured with
 * `playwright test --list --shard=N/2` against the unsharded listing.
 *
 * The browser install overlaps the Turbo build (#12715): one step runs both,
 * waits for each, and fails if either fails.
 */
const WORKFLOW = loadWorkflow("e2e-screenshots.yml");
const shards = getJob(WORKFLOW, "screenshots");
const merge = getJob(WORKFLOW, "screenshots-merge");

describe("e2e-screenshots.yml shards", () => {
  it("runs two shards and lets both finish when one fails", () => {
    expect(shards.strategy.matrix.shard).toEqual([1, 2]);
    expect(shards.strategy["fail-fast"]).toBe(false);
  });

  it("takes the shard total from the matrix and keeps two workers", () => {
    const run = getStep(shards, "Run E2E tests");
    expect(run.run).toBe('pnpm --dir apps/hospitality test:e2e --shard="${SHARD}/${SHARD_TOTAL}"');
    expect(run.env).toMatchObject({
      SHARD: "${{ matrix.shard }}",
      SHARD_TOTAL: "${{ strategy.job-total }}",
      HOSPITALITY_E2E_WORKERS: "2",
    });
  });

  it("uploads per-shard names that cannot collide, always", () => {
    const upload = getStep(shards, "Upload screenshots");
    expect(upload.if).toBe("always()");
    expect(upload.with.name).toBe("e2e-screenshots-shard-${{ matrix.shard }}");
  });

  it("keeps every shard within the original 30 minute limit", () => {
    expect(shards["timeout-minutes"]).toBe(30);
  });

  it("republishes the shards as the single e2e-screenshots artifact", () => {
    expect([merge.needs].flat()).toEqual(["screenshots"]);
    expect(merge.if).toContain("always()");
    const step = getStep(merge, "Merge screenshot artifacts");
    expect(step.uses).toMatch(/^actions\/upload-artifact\/merge@[0-9a-f]{40}\b/);
    expect(step.with).toMatchObject({
      name: "e2e-screenshots",
      pattern: "e2e-screenshots-shard-*",
      "retention-days": 30,
    });
  });

  it("fails the merge job when a shard did not succeed", () => {
    const step = getStep(merge, "All shards passed");
    expect(step.env.SHARDS_RESULT).toBe("${{ needs.screenshots.result }}");
    expect(step.run).toContain('[ "$SHARDS_RESULT" = "success" ]');
  });
});

describe("e2e-screenshots.yml overlaps browser install with the build", () => {
  const step = getStep(
    shards,
    "Install Playwright browsers and build hospitality and dependencies"
  );

  it("runs both, with the fonts, and fails if either fails", () => {
    expect(step.run).toContain("playwright install --with-deps chromium");
    expect(step.run).toContain("pnpm build --filter @mbe/hospitality...");
    expect(step.run).toContain('wait "$install_pid"');
    expect(step.run).toContain('[ "$build_ok" -eq 1 ] && [ "$install_ok" -eq 1 ]');
  });

  it("starts the install in the background before the build", () => {
    const install = step.run.indexOf("playwright install");
    const build = step.run.indexOf("pnpm build");
    expect(step.run.slice(install, build)).toMatch(/&\n\s*install_pid=\$!/);
  });
});
