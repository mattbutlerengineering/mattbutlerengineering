// post-deploy-check.yml probes the deployed surface with TWO jobs of 26-80
// seconds (it was three until the two single-shot probes merged into one job
// to pay one billing floor; the 2026-12-13 measurement below is from the
// three-job shape and is kept verbatim as the reason for the choice, not as a
// current price). It probed with THREE jobs of 2-60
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
// cancelled while pending never reaches a runner. The in-flight probe then
// finishes and PUBLISHES, and the newest arrival still runs.
//
// This is NOT a minutes saving, and must not be scored as one. Simulating the
// one-running-plus-one-pending queue over this workflow's real arrivals (93
// billing arrivals in 0.66 d, successful-probe wall p50 61s p90 75s) drops
// ZERO runs while pending at 61s and two at 120s, i.e. 0-9 billed min/day:
// supersession here is almost always a 2-deep overlap, where `false` spends the
// same three minutes and gets a published result instead of nothing. A probe
// run to completion can even bill one minute MORE than one cancelled early (4
// against 3, runs 49131464108 and 49131221467). The case for this change is the
// signal, not the spend.
//
// The direction is opposite to #11808's on e2e-screenshots.yml, and for a
// measured reason: there one superseded run billed ~36 minutes to completion,
// so cancelling it mid-flight really did save 36 minutes. Here a probe bills
// about three minutes whether it is cancelled after one second or runs to
// completion, so cancelling mid-flight buys nothing and discards the result.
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

  // Both arms are pinned by their RESOLVED value, not by substring: asserting
  // only that the group "contains github.workflow" and "does not match
  // github.sha" let `|| 'deploy'` be swapped for `|| github.run_number` — which
  // gives every deploy its own group, deletes supersession outright and runs all
  // 94 probes a day — while every assertion stayed green.
  const [, dispatchArm, autoArm] =
    (workflow.concurrency?.group ?? "").match(
      /\|\| format\('\{0\}-\{1\}', github\.workflow, github\.event_name == 'workflow_dispatch' && (\S+) \|\| (\S+)\) \}\}$/
    ) ?? [];

  it("keeps every deploy-triggered probe in one group, so supersession still applies", () => {
    // A literal, so every `workflow_run` probe lands in `<workflow>-deploy`.
    // Anything per-run here (a SHA, a run id, a run number) is the bug above.
    expect(autoArm).toBe("'deploy'");
  });

  it("gives a manual dispatch its own group, so queueing cannot silently drop it", () => {
    // With `cancel-in-progress: false` a pending run is the one that gets
    // dropped. A `workflow_dispatch` is an operator asking for this probe now,
    // so it must neither be dropped by the next deploy nor drop that deploy's
    // probe. `github.run_id` is unique per run and always truthy.
    expect(dispatchArm).toBe("github.run_id");
  });

  it("keeps a skipped deploy run out of the shared group", () => {
    // Pulumi Deploy also follows another workflow. When it skips a fork PR's run
    // it still completes, as a run of this repo, and would drop a pending probe.
    expect(workflow.concurrency.group).toContain(
      "(github.event.workflow_run.conclusion == 'skipped' && format('skipped-{0}', github.run_id)) ||"
    );
  });
});
