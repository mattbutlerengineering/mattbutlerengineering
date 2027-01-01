// #10192/#13628: GitHub cancels the PENDING run of a concurrency group when a
// newer run queues, even with `cancel-in-progress: false`, and a run the job
// `if:` skips still counts. The reviewed-merge job inside the consolidated
// merge-queue workflow keeps the same guard. These tests evaluate the real
// `concurrency.group` expression and reviewed job condition.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { evaluateTemplate } from "../lib/workflow-expression.mjs";

const wf = load(
  readFileSync(new URL("../../.github/workflows/merge-queue.yml", import.meta.url), "utf8")
);
const group = (github) => evaluateTemplate(wf.concurrency.group, github);
const reviewed = wf.jobs["reviewed-merge"];

const sweep = {
  event_name: "workflow_run",
  event: { workflow_run: { conclusion: "success", event: "pull_request" } },
  run_id: 1,
};
const labeled = (label, n, run_id) => ({
  event_name: "pull_request_target",
  event: { label: { name: label }, pull_request: { number: n } },
  run_id,
});

describe("merge-queue reviewed-merge job (#10192, #13628)", () => {
  it("never uses cancel-in-progress: true (would kill an executing merge)", () => {
    expect(wf.concurrency["cancel-in-progress"]).toBe(false);
  });

  it("keeps the CI, Parallel PR Review, and E2E Tests completion arms", () => {
    expect(wf.on.workflow_run.workflows).toEqual(["CI", "Parallel PR Review", "E2E Tests"]);
  });

  it("arms auto-merge when immediate PUT /merge is blocked by pending required checks", () => {
    const mergeStep = reviewed.steps.find((s) => s.name === "Merge");
    expect(mergeStep.run).toContain('gh pr merge "$pr" --auto --squash --match-head-commit "$sha"');
  });

  it("serializes immediate merges to at most one PR per sweep (#13178)", () => {
    const mergeStep = reviewed.steps.find((s) => s.name === "Merge");
    expect(mergeStep.run).toMatch(/\n\s+else\n[\s\S]*?\n\s+break\n/);
  });

  it("a cancelled CI completion cannot displace a queued sweep", () => {
    const cancelled = {
      ...sweep,
      run_id: 2,
      event: { workflow_run: { conclusion: "cancelled", event: "pull_request" } },
    };
    expect(group(cancelled)).not.toBe(group(sweep));
    expect(group(cancelled)).toContain("2");
  });

  describe("jobs.reviewed-merge.if", () => {
    const runs = (github) => evaluateTemplate(`\${{ ${reviewed.if} }}`, github) === "true";
    const ciDone = (conclusion, event = "pull_request") => ({
      event_name: "workflow_run",
      event: { workflow_run: { conclusion, event } },
    });
    const label = (name) => ({
      event_name: "pull_request_target",
      event: { label: { name } },
    });

    it("runs for a successful CI completion", () => {
      expect(runs(ciDone("success"))).toBe(true);
    });

    it("is skipped for failed and cancelled CI completions", () => {
      expect(runs(ciDone("failure"))).toBe(false);
      expect(runs(ciDone("cancelled"))).toBe(false);
    });

    // A push to `main` changes no input decideReviewedMerge() reads (PR state,
    // draft, labels, files, the owner's verdict comments, `CI Gate` on the PR's
    // head), so such a sweep can only repeat a decision another arm already
    // triggered. Mirrors the merge-queue workflow, which filters the same event.
    it("is skipped when the CI run it followed was a push to main", () => {
      expect(runs(ciDone("success", "push"))).toBe(false);
    });

    it("still runs for a pull_request or dispatched CI completion", () => {
      expect(runs(ciDone("success", "pull_request"))).toBe(true);
      expect(runs(ciDone("success", "workflow_dispatch"))).toBe(true);
    });

    // The sweeps this diff drops are backstopped by the remaining non-push CI
    // completions, with the cron a best-effort extra (GitHub delivers `15,45`
    // 1-4 times a day, not 48). Both arms must stay unconditional all the same.
    it("runs for the cron and for a manual dispatch", () => {
      expect(runs({ event_name: "schedule", event: { schedule: "15,45 * * * *" } })).toBe(true);
      expect(runs({ event_name: "workflow_dispatch", event: {} })).toBe(true);
    });

    it("runs for the reviewed label and not for another label", () => {
      expect(runs(label("reviewed"))).toBe(true);
      expect(runs(label("needs-review"))).toBe(false);
    });
  });

  it("a non-reviewed label event is grouped per PR (relevant to enqueuer jobs)", () => {
    expect(group(labeled("needs-review", 7, 3))).not.toBe(group(sweep));
    expect(group(labeled("needs-review", 7, 3))).toBe("merge-queue-pr-7");
  });

  it("a reviewed label event is grouped per PR, apart from the sweeps", () => {
    expect(group(labeled("reviewed", 7, 4))).toBe(group(labeled("reviewed", 7, 5)));
    expect(group(labeled("reviewed", 7, 4))).not.toBe(group(labeled("reviewed", 8, 4)));
    expect(group(labeled("reviewed", 7, 4))).not.toBe(group(sweep));
  });

  it("the cron arm cannot be starved by the event-driven arm", () => {
    const cron = { event_name: "schedule", event: { schedule: "15,45 * * * *" }, run_id: 6 };
    expect(group(cron)).not.toBe(group(sweep));
    expect(group(cron)).toBe(group({ ...cron, run_id: 9 }));
  });

  it("a push-to-main CI completion cannot displace a queued sweep", () => {
    const push = {
      ...sweep,
      run_id: 8,
      event: { workflow_run: { conclusion: "success", event: "push" } },
    };
    expect(group(push)).not.toBe(group(sweep));
    expect(group(push)).toContain("8");
  });

  it("successful CI completions still share one latest-wins sweep group", () => {
    expect(group(sweep)).toBe(group({ ...sweep, run_id: 99 }));
  });
});

// #15652: `Hospitality E2E` is a commit status posted mid-run by `e2e.yml`
// (workflow name `E2E Tests`), well before that workflow's advisory jobs
// (Marketing E2E, Gen E2E, visual regression, ...) let the whole run
// conclude. `workflow_run` only fires on that final conclusion, so a PR
// handed to reviewed-merge while Hospitality E2E was still pending got no
// wake-up when it turned green — only the 15/45 cron, hours later. A
// `status` trigger fires the moment the commit status itself posts.
describe("merge-queue reviewed-merge wakes on the Hospitality E2E status (#15652)", () => {
  const statusEvent = (context, state, run_id = 1) => ({
    event_name: "status",
    event: { context, state },
    run_id,
  });
  const runs = (github) => evaluateTemplate(`\${{ ${reviewed.if} }}`, github) === "true";

  it("declares a status trigger", () => {
    expect(wf.on.status).not.toBeUndefined();
  });

  it("runs reviewed-merge when Hospitality E2E posts success", () => {
    expect(runs(statusEvent("Hospitality E2E", "success"))).toBe(true);
  });

  it("does not run for a pending or failing Hospitality E2E status", () => {
    expect(runs(statusEvent("Hospitality E2E", "pending"))).toBe(false);
    expect(runs(statusEvent("Hospitality E2E", "failure"))).toBe(false);
  });

  it("does not run for an unrelated status context", () => {
    expect(runs(statusEvent("CI Gate", "success"))).toBe(false);
  });

  it("groups matching status events by context, apart from the cron and PR-label arms", () => {
    const match = statusEvent("Hospitality E2E", "success");
    expect(group(match)).toBe(group({ ...match, run_id: 2 }));
    expect(group(match)).not.toBe(group(sweep));
    expect(group(match)).not.toBe("merge-queue");
  });

  it("groups a non-matching status event as a noop, never the shared fallback group", () => {
    const miss = statusEvent("CI Gate", "success");
    expect(group(miss)).toContain("noop");
    expect(group(miss)).not.toBe("merge-queue");
  });
});
