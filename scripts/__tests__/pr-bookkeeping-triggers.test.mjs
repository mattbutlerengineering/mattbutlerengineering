import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { getJob, jobRunText, listWorkflowFiles, loadWorkflow } from "../lib/workflow.mjs";

// #10011: per-PR bookkeeping workflows skip cheaply when their outcome cannot
// change. A job skipped by `if:` takes no runner.
const read = (name) =>
  readFileSync(fileURLToPath(new URL(`../../.github/workflows/${name}`, import.meta.url)), "utf-8");

// #11122: both unreviewed enqueue paths share the `enqueue-auto-merge` job, so
// the gate that decides whether a path runs is the `if:` of its own step; the
// job `if:` is only their union. Assert the step gate, or a path could widen
// without the assertion noticing. `.if` is undefined on an ungated step, and
// `String(undefined)` fails every `toContain` below rather than passing blank.
const stepArm = (doc, step) =>
  String(doc.jobs["enqueue-auto-merge"].steps.find((s) => s.name === step || s.id === step)?.if);

describe("merge-queue.yml auto-merge enqueuer", () => {
  const src = read("merge-queue.yml");
  const doc = load(src);
  const job = stepArm(doc, "pr");

  it("skips pull_request_target events for PRs without the auto-merge label", () => {
    expect(job).toContain("github.event_name == 'pull_request_target'");
    expect(job).toContain("contains(github.event.pull_request.labels.*.name, 'auto-merge')");
    expect(job).toContain("github.event.label.name != 'reviewed'");
  });

  // The `check_suite` trigger was a third copy of signals the other triggers
  // already carry, and it is gone. Of `scripts/merge-guard.mjs`'s three
  // conditions, the two that can change for a PR carrying `auto-merge` are
  // `CI Gate` green on the PR's CURRENT head and a `tier:*` label — the review
  // verdict (#11232) never binds, because every `auto-merge` producer opens
  // from `automation/*`, which `isBookkeepingPr` excludes. Both keep a trigger
  // below: `workflow_run: [CI]` for a CI run not dispatched by GITHUB_TOKEN
  // (one that was fires no `workflow_run`, so ci.yml's `Re-evaluate
  // auto-merge` step dispatches this workflow instead, #11688), and
  // `pull_request_target` `labeled`/`synchronize` for every label and head
  // change. A check suite belonging to any other workflow moves neither, so
  // its evaluation could only repeat one already made.
  // Measured over 2026-12-10T08:16:34Z..19:17:32Z (193 `auto-merge.yml` runs):
  // 31 `check_suite` runs reached a runner, every one of them on a head SHA a
  // `workflow_run` run had already evaluated, none enabled auto-merge, and
  // each billed the one-minute minimum for 6-23s of work — 67.5 billed
  // min/day. `merge-queue.yml`'s cron is the slow backstop.
  it("drops the check_suite trigger", () => {
    expect(src).not.toMatch(/^\s*check_suite:/m);
    expect(src).not.toContain("github.event.check_suite");
  });

  it("keeps a trigger for each input merge-guard reads", () => {
    const on = doc.on ?? doc[true];
    expect(on.workflow_run.workflows).toEqual(expect.arrayContaining(["CI"]));
    expect(on.pull_request_target.types).toEqual(
      expect.arrayContaining(["labeled", "synchronize"])
    );
    expect(job).toContain("github.event.workflow_run.name == 'CI'");
    expect(job).toContain("github.event.workflow_run.conclusion == 'success'");
  });

  // #11122: on a `CI` success every enqueue path is evaluated, and a job that
  // reaches a runner bills a full minute however little it does. Measured
  // 2026-12-25: 94 executing merge-queue jobs, p50 10 s, max 22 s, so all 94
  // billed the 1-minute floor. The two unreviewed enqueue paths have
  // byte-identical `permissions:`, the same `secrets.GITHUB_TOKEN` and the
  // same `workflow_run` arm, so they share ONE job and each path carries its
  // own step-level `if:`. Two jobs here is two billed minutes for ~20 s of
  // GitHub API reads.
  it("evaluates both unreviewed enqueue paths in one job", () => {
    const enqueuers = Object.entries(doc.jobs)
      .filter(([, j]) =>
        (j.steps ?? []).some((s) => s.run?.includes("merge-queue-eligibility.mjs"))
      )
      .map(([id]) => id);
    expect(enqueuers).toEqual(["enqueue-auto-merge"]);
  });

  // Sharing a job means GitHub's implicit `success()` would let a failure in
  // the has-pr step skip the auto-merge path, which two separate jobs never
  // did: one 502 from a `gh pr view` on an unrelated has-pr PR would stop an
  // `auto-merge` PR being armed, and no schedule arm retries that path.
  it("arms auto-merge even when the has-pr step fails", () => {
    for (const step of ["pr", "Check auto-merge eligibility"]) {
      expect(stepArm(doc, step)).toContain("!cancelled()");
    }
    // `!cancelled()` waives the implicit gate on the setup steps too, so the
    // path that runs merge-guard from source requires them back explicitly.
    expect(stepArm(doc, "pr")).toContain("steps.checkout.outcome == 'success'");
    expect(stepArm(doc, "pr")).toContain("steps.node.outcome == 'success'");
  });

  // The step `if:`s decide which path runs; the job `if:` decides whether any
  // runner starts at all. Drop an arm from it and every step assertion above
  // still passes while that path silently stops running.
  it("starts a runner for every event either path runs on", () => {
    const union = String(doc.jobs["enqueue-auto-merge"].if).replace(/\s+/g, " ");
    for (const clause of [
      "github.event.workflow_run.name == 'CI'",
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event != 'push'",
      "github.event.schedule == '*/30 * * * *'",
      "inputs.pr_number == '' || github.ref == 'refs/heads/main'",
      "github.event.label.name != 'reviewed'",
      "contains(github.event.pull_request.labels.*.name, 'has-pr')",
      "contains(github.event.pull_request.labels.*.name, 'needs-review')",
      "contains(github.event.pull_request.labels.*.name, 'auto-merge')",
    ]) {
      expect(union).toContain(clause);
    }
  });
});

describe("merge-queue.yml has-pr enqueuer", () => {
  const src = read("merge-queue.yml");
  const doc = load(src);
  const job = stepArm(doc, "Enable auto-merge for verified agent PRs");

  it("skips PR events unless the PR carries has-pr or needs-review", () => {
    expect(job).toContain("github.event.label.name != 'reviewed'");
    expect(job).toContain("contains(github.event.pull_request.labels.*.name, 'has-pr')");
    expect(job).toContain("contains(github.event.pull_request.labels.*.name, 'needs-review')");
  });

  it("still runs on schedule and dispatch, and keeps every PR event type", () => {
    expect(src).toContain("types: [labeled, unlabeled, synchronize, opened, reopened]");
    expect(src).toContain("schedule:");
    expect(src).toContain("workflow_dispatch");
  });
});

describe("ai-attribution.yml", () => {
  it("skips when agent-authored is already on the PR", () => {
    expect(read("ai-attribution.yml")).toMatch(
      /if: \$\{\{ !contains\(github\.event\.pull_request\.labels\.\*\.name, 'agent-authored'\) \}\}/
    );
  });
});

describe("adr-check.yml", () => {
  // ci.yml's architecture-audit chains to `prepare` (gated on has_code), so an
  // ADR-only markdown PR gets no check-adr there; this workflow must cover it.
  const doc = load(read("adr-check.yml"));
  const on = doc.on ?? doc[true];

  it("triggers on PRs only for check-adr inputs, including docs/adr/**", () => {
    expect(on.pull_request.branches).toEqual(["main"]);
    expect(on.pull_request.paths).toEqual(
      expect.arrayContaining([
        "docs/adr/**",
        "tools/cli/src/check-adr.ts",
        "tools/cli/src/commands/adr*.ts",
      ])
    );
  });

  // #10009: the push arm was a SECOND full `check-adr` on every push to main.
  // ci.yml's `static-checks` job already runs `check-adr`, and `prepare` forces
  // has_code=true on every non-pull_request event, so that job is reached on
  // every push. Measured over the 12 h to 2026-12-11T13:00Z: `adr-check.yml`
  // push jobs 34/day and ci.yml `Static Checks` push jobs 34/day, exactly 1:1,
  // at 34 billed min/day for the duplicate; 100 of the 100 newest adr-check
  // push runs were green, so the arm never caught anything ci.yml missed.
  it("declares no push arm, because ci.yml audits every push to main", () => {
    expect(on.push).toBeUndefined();
  });

  // The preconditions that make the removal above safe. Each one is pinned
  // rather than written in prose: if any stops holding, `check-adr` would stop
  // covering pushes to `main` and this workflow's push arm has to come back.
  describe("the precondition that keeps check-adr on every push to main", () => {
    const ciSrc = read("ci.yml");
    const ci = load(ciSrc);
    const ciOn = ci.on ?? ci[true];

    it("ci.yml runs on pushes to main", () => {
      expect(ciOn.push.branches).toEqual(["main"]);
    });

    // A push whose every file is one of these runs no ci.yml -- and so no
    // check-adr. That is only safe while none of them is an input check-adr
    // reads. Widening this list means re-adding the push arm here.
    it("ci.yml's push paths-ignore holds nothing check-adr reads", () => {
      expect(ciOn.push["paths-ignore"]).toEqual(["*.png", ".gitignore", "LICENSE"]);
    });

    it("ci.yml's static-checks job runs check-adr", () => {
      const runsCheckAdr = (ci.jobs["static-checks"].steps ?? []).some((step) =>
        (step.run ?? "").includes("start check-adr")
      );
      expect(runsCheckAdr).toBe(true);
    });

    it("static-checks is gated only on has_code, which prepare forces on every push", () => {
      expect(ci.jobs["static-checks"].if).toBe("needs.prepare.outputs.has_code == 'true'");
      expect(ciSrc).toMatch(
        /if \[ "\$EVENT_NAME" != "pull_request" \]; then\n\s*echo "has_code=true"/
      );
    });
  });
});

// #10009: one `issues: closed` webhook used to start TWO workflows, and a job
// that reaches a runner bills a full minute however short it is. Measured over
// 2026-12-09T05:12:00Z..2026-12-12T16:31:51Z (3.472 d): every one of the 125
// `promote-unblocked-issues.yml` `issues` runs paired, within 60 s, with a
// `tracking-checkbox.yml` `issues` run for the same close — a 1:1 duplicate at
// 36.0 events/day. Neither job spends the minute it bills: both have a p50 of
// 9-10 s and a MAXIMUM of 24-26 s over their 300 newest runs, with zero runs
// past 60 s, so the second minute is pure per-job rounding, 36.0 billed
// min/day (252 runner-min/week).
//
// `promote-unblocked-issues.mjs` takes no event-specific input — it sweeps
// every open issue carrying `Depends on: #N` — so which close triggered it
// never mattered, and running it as a second step of the close that already
// pays for a runner costs nothing but its own 10 s. Both scripts still run on
// every close and both still fail the job on the same inputs.
describe("issues: closed costs ONE runner, not two", () => {
  const issueClosedWorkflows = () =>
    listWorkflowFiles().filter((file) => {
      const issues = loadWorkflow(file).on.issues;
      return Boolean(issues) && (issues.types ?? []).includes("closed");
    });

  it("routes the close to exactly one workflow", () => {
    // Guards the predicate: a trigger rename that empties this list would make
    // the assertion vacuous.
    expect(issueClosedWorkflows()).toEqual(["tracking-checkbox.yml"]);
  });

  it("runs BOTH bookkeeping scripts on that one runner", () => {
    const job = getJob(loadWorkflow("tracking-checkbox.yml"), "sync-checklist");
    const text = jobRunText(job);
    expect(text).toContain("scripts/tick-tracking-checkbox.mjs");
    expect(text).toContain("scripts/promote-unblocked-issues.mjs");
  });

  it("promotes only on a close, never on a reopen", () => {
    const job = getJob(loadWorkflow("tracking-checkbox.yml"), "sync-checklist");
    const promote = job.steps.find((s) => (s.run ?? "").includes("promote-unblocked-issues.mjs"));
    expect(promote).toBeTruthy();
    expect(String(promote.if)).toContain("github.event.action == 'closed'");
  });

  it("lets neither script mask the other's failure, and silences neither", () => {
    const job = getJob(loadWorkflow("tracking-checkbox.yml"), "sync-checklist");
    const promote = job.steps.find((s) => (s.run ?? "").includes("promote-unblocked-issues.mjs"));
    // A failing tick step must not SKIP the promote step the way a separate
    // workflow could not be skipped...
    expect(String(promote.if)).toMatch(/!cancelled\(\)|always\(\)/);
    // ...and neither step may swallow its own failure: the job must still go
    // red on exactly the inputs that reddened either workflow before.
    for (const step of job.steps) {
      expect(step["continue-on-error"]).toBeFalsy();
    }
  });

  it("keeps the per-issue serialization that stops two PATCHes racing", () => {
    const wf = loadWorkflow("tracking-checkbox.yml");
    expect(wf.concurrency.group).toContain("github.event.issue.number");
    expect(String(wf.concurrency["cancel-in-progress"])).toBe("false");
  });

  it("leaves promote-unblocked-issues.yml no event arm of its own", () => {
    const on = loadWorkflow("promote-unblocked-issues.yml").on;
    expect(on.issues).toBeFalsy();
    expect(on.pull_request).toBeFalsy();
    // Kept as a manual escape hatch, mirroring drift-fix.yml: the sweep reads
    // no event payload, so a human or agent can run it on demand.
    expect(on).toHaveProperty("workflow_dispatch");
  });
});

// #10009's sibling arm, same root cause and same fix. `pull_request: closed`
// started a runner of its own for every PR close: measured 100 runs over
// 2026-12-13T14:02:45Z..2026-12-14T07:08:58Z (0.71 d) = 140 runs/day, 100 of
// 100 `success` with ZERO skipped at job level, each billing GitHub's
// one-minute minimum for a run whose whole lifetime has a p50 of 16 s. Over
// the 7 days to 2026-12-14T07:00Z the same workflow listed 682 runs = 93/day,
// so the arm costs 93-140 billed min/day.
//
// 99 of the 101 PRs closed in that window merged, and all 101 targeted `main`
// (`search/issues`, `is:pr is:closed closed:>=2026-12-13T14:00:00Z`), so a
// merged close and a push to `main` are the same population here: 98 commits
// landed on `main` over the same window. `post-merge.yml` already pays a
// runner for every one of those pushes, so the sweep rides it for free.
//
// What the move gives up, stated rather than hidden: the 2% of closes that do
// not merge, and any PR merged into a base other than `main`, lose their
// event-driven promotion and fall back to scheduled-issue-completion.yml's
// 12 h "promote" tick. `post-merge.yml` also carries
// `cancel-in-progress: true`, so a merge burst collapses into one run — which
// loses nothing, because the sweep enumerates every open issue carrying
// `Depends on: #N` rather than the one the event named.
describe("pull_request: closed costs NO runner of its own", () => {
  const prClosedWorkflows = () =>
    listWorkflowFiles().filter((file) => {
      const pr = loadWorkflow(file).on.pull_request;
      return Boolean(pr) && (pr.types ?? []).includes("closed");
    });

  it("leaves no bookkeeping workflow whose only reason to exist is a PR close", () => {
    // Guards the predicate: a trigger rename that empties this list would make
    // the assertion vacuous. The two survivors each do work of their own on a
    // close, and both already skip cheaply at job level.
    expect(prClosedWorkflows().sort()).toEqual(["preview-deploy.yml", "revert-watchdog.yml"]);
    expect(prClosedWorkflows()).not.toContain("promote-unblocked-issues.yml");
  });

  it("runs the sweep as a step of the push that already pays for a runner", () => {
    const job = getJob(loadWorkflow("post-merge.yml"), "promote");
    expect(jobRunText(job)).toContain("scripts/promote-unblocked-issues.mjs");
  });

  it("grants that job issues: write and keeps contents read-only (#13169)", () => {
    const wf = loadWorkflow("post-merge.yml");
    const scopes = { ...(wf.permissions ?? {}), ...(getJob(wf, "promote").permissions ?? {}) };
    expect(scopes.issues).toBe("write");
    expect(scopes.contents).toBe("read");
  });

  it("no longer runs regen or pushes [skip ci] commits to main, and silences no failure (#13169)", () => {
    const job = getJob(loadWorkflow("post-merge.yml"), "promote");
    const text = jobRunText(job);
    expect(text).not.toContain("pnpm regen");
    expect(text).not.toContain("git commit");
    expect(text).not.toContain("git push");
    expect(text).not.toContain("[skip ci]");
    for (const step of job.steps) {
      expect(step["continue-on-error"]).toBeFalsy();
    }
  });
});
