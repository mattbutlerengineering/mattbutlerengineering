// post-deploy-check.yml probes the deployed surface with THREE jobs of 2-60
// seconds each, so every job it starts bills GitHub's 1-minute floor. With
// `cancel-in-progress: true` a newer deploy killed the probe already holding
// those three runners: measured 2026-12-13 over the workflow's own 7-day
// listing, 160 of its 726 runs (499 success, 67 skipped, 0 failure) concluded
// `cancelled`, and 12 of 12 sampled cancelled runs had all three jobs reach a
// runner (1-60s each) — 480 billed minutes over 7 days, ~69 a day, for no
// signal at all, because a cancelled probe reports nothing.
//
// `false` moves the drop from mid-flight to the queue: GitHub keeps at most
// one PENDING run per group and cancels it when a newer one queues, and a run
// cancelled while pending never reaches a runner, so it bills zero. The
// in-flight probe finishes and publishes its result, and the newest arrival
// still runs, so this strictly increases the signal while removing the spend.
//
// The direction is opposite to #11808's on e2e-screenshots.yml, and for a
// measured reason: there one superseded run billed ~36 minutes to completion,
// so cancelling it mid-flight saved 36 minutes. Here a probe bills 3 minutes
// whether it is cancelled after one second or runs to completion, so
// cancelling mid-flight saves nothing and discards the result.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const workflow = load(
  readFileSync(new URL("../../.github/workflows/post-deploy-check.yml", import.meta.url), "utf8")
);

describe("post-deploy-check.yml concurrency", () => {
  it("drops a superseded probe while pending, not after it has taken three runners", () => {
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  });

  it("keeps every deploy-triggered probe in one group, so supersession still applies", () => {
    const { group } = workflow.concurrency ?? {};
    // Not keyed by SHA or run id for the automatic arm: that would give every
    // deploy its own group and run all 94 probes a day instead of superseding.
    expect(group).toContain("github.workflow");
    expect(group).not.toMatch(/head_sha|github\.sha/);
  });

  it("gives a manual dispatch its own group, so queueing cannot silently drop it", () => {
    // With `cancel-in-progress: false` a pending run is the one that gets
    // dropped. A `workflow_dispatch` is an operator asking for this probe now,
    // so it must neither be dropped by the next deploy nor drop that deploy's
    // probe.
    const { group } = workflow.concurrency ?? {};
    expect(group).toContain("workflow_dispatch");
    expect(group).toContain("github.run_id");
  });
});
