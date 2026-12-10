import { describe, it, expect } from "vitest";
import {
  jobTimes,
  criticalChain,
  summarizeJobs,
  attributeWall,
  wallByRecency,
  sampleCoveredDays,
  backlogNow,
  summarizeDeploys,
  verdictRows,
  verdictSample,
  verdictListing,
  CI_WORKFLOW,
  DEFAULT_EVENT,
  RUN_PROJECTION,
  renderMarkdown,
} from "../dev-speed-report.mjs";
import { selectGateSample } from "../collect-sdlc-speed.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dev-speed-report.mjs", import.meta.url));
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

const at = (min) => new Date(Date.UTC(2026, 10, 27, 12, 0, 0) + min * 60_000).toISOString();

// Shape of one `actions/runs/<id>/jobs` entry.
const job = (name, created, started, completed, over = {}) => ({
  name,
  conclusion: "success",
  created_at: at(created),
  started_at: started === null ? null : at(started),
  completed_at: completed === null ? null : at(completed),
  ...over,
});

// Build waits 2 min for a runner and runs 3; Test starts when Build ends, waits
// 4 and runs 5; Lint is off the critical path; CI Gate closes the run at 15 min.
const runA = {
  run: { id: 1, created_at: at(0) },
  jobs: [
    job("Build", 0, 2, 5),
    job("Lint", 0, 1, 2),
    job("Test", 5, 9, 14),
    job("CI Gate", 14, 14.5, 15),
  ],
};

describe("jobTimes", () => {
  it("splits a job into queue wait and run time in minutes", () => {
    expect(jobTimes(job("Build", 0, 2, 5))).toEqual({ name: "Build", runMin: 3, queueMin: 2 });
  });

  it("returns null for a job that did not run to success or failure", () => {
    expect(jobTimes(job("E2E", 0, 1, 2, { conclusion: "skipped" }))).toBeNull();
    expect(jobTimes(job("E2E", 0, 1, 2, { conclusion: "cancelled" }))).toBeNull();
    expect(jobTimes(job("E2E", 0, null, null))).toBeNull();
  });
});

describe("criticalChain", () => {
  it("walks back from CI Gate through the job that released each start", () => {
    expect(criticalChain(runA.jobs).map((j) => j.name)).toEqual(["Build", "Test", "CI Gate"]);
  });

  it("is empty when CI Gate never completed", () => {
    expect(criticalChain([job("Build", 0, 2, 5)])).toEqual([]);
  });
});

describe("summarizeJobs", () => {
  it("reports median and p90 run time and queue wait per job, slowest first", () => {
    const rows = summarizeJobs([runA]);
    expect(rows.map((r) => r.name)).toEqual(["Test", "Build", "Lint", "CI Gate"]);
    expect(rows[0]).toEqual({
      name: "Test",
      n: 1,
      runP50: 5,
      runP90: 5,
      queueP50: 4,
      queueP90: 4,
      criticalShare: 1,
    });
    expect(rows.find((r) => r.name === "Lint").criticalShare).toBe(0);
  });

  it("exposes a cache-miss tail as a p90 far above the median", () => {
    const fast = (id) => ({
      run: { id, created_at: at(0) },
      jobs: [job("Test", 0, 0, 1), job("CI Gate", 1, 1, 1.5)],
    });
    const slow = {
      run: { id: 99, created_at: at(0) },
      jobs: [job("Test", 0, 0, 14), job("CI Gate", 14, 14, 14.5)],
    };
    const [test] = summarizeJobs([...[1, 2, 3, 4, 5, 6, 7, 8].map(fast), slow, slow]);
    expect(test).toMatchObject({ name: "Test", n: 10, runP50: 1, runP90: 14 });
  });
});

describe("summarizeJobs by recency", () => {
  const NOW = Date.parse(at(0));
  const DAYS = 7;
  // `Test` ran 14 min on the older side of the window and 1 min on the newer
  // side: the shape a retired job set leaves behind, where the whole window's
  // p90 reports a tail that has stopped being produced (#10009).
  const testRun = (id, createdMin, runMin) => ({
    run: { id, created_at: at(createdMin) },
    jobs: [job("Test", 0, 0, runMin), job("CI Gate", runMin, runMin, runMin + 0.5)],
  });
  const older = [1, 2, 3].map((id) => testRun(id, -6000, 14));
  const newer = [4, 5, 6, 7].map((id) => testRun(id, -1000, 1));

  it("reports each job over the newest side too, so a stopped tail is visible", () => {
    const [test] = summarizeJobs([...older, ...newer], { now: NOW, days: DAYS });
    expect(test).toMatchObject({ name: "Test", n: 7, runP50: 1, runP90: 14 });
    expect(test.recent).toMatchObject({ n: 4, runP50: 1, runP90: 1 });
  });

  // The header's "newest Nd" and these columns are read against each other, so
  // one cut has to serve both.
  it("cuts the window where wallByRecency cuts it", () => {
    const sample = [...older, ...newer];
    const [test] = summarizeJobs(sample, { now: NOW, days: DAYS });
    expect(test.recent.n).toBe(wallByRecency(sample, NOW, DAYS).recent.runs);
  });

  it("reads zeros, never NaN, for a job with no run on the newest side", () => {
    const [test] = summarizeJobs(older, { now: NOW, days: DAYS });
    expect(test.recent).toMatchObject({ n: 0, runP50: 0, runP90: 0, queueP50: 0, queueP90: 0 });
  });

  it("leaves the row shape alone when no window is given", () => {
    expect(summarizeJobs([...older, ...newer])[0].recent).toBeUndefined();
  });
});

describe("attributeWall", () => {
  it("splits push to CI Gate into critical-path run time and waiting", () => {
    // 15 min wall; Build 3 + Test 5 + Gate 0.5 = 8.5 min of work on the chain.
    expect(attributeWall([runA])).toEqual({
      runs: 1,
      p50: 15,
      p90: 15,
      queueShare: 0.43,
      queueShareSlowest: 0.43,
    });
  });

  it("skips a run whose CI Gate never completed", () => {
    const noGate = { run: { id: 2, created_at: at(0) }, jobs: [job("Build", 0, 2, 5)] };
    expect(attributeWall([runA, noGate]).runs).toBe(1);
  });

  it("returns zeros, never NaN, for no runs", () => {
    expect(attributeWall([])).toEqual({
      runs: 0,
      p50: 0,
      p90: 0,
      queueShare: 0,
      queueShareSlowest: 0,
    });
  });
});

// A run created `agoMin` before `now`, whose CI Gate closes `wallMin` after the push.
const runAt = (id, agoMin, wallMin) => {
  const push = -agoMin;
  const gate = push + wallMin;
  return {
    run: { id, created_at: at(push) },
    jobs: [job("Build", push, push, gate - 0.5), job("CI Gate", gate - 0.5, gate - 0.5, gate)],
  };
};

describe("wallByRecency", () => {
  const NOW = Date.parse(at(0));
  const DAYS = 7;
  // Three slow runs older than the cut and three fast ones newer than it:
  // the shape a job-count change leaves behind mid-window, where the whole
  // window's p90 reports a tail that is no longer being produced.
  const older = [runAt(1, 6000, 180), runAt(2, 5900, 170), runAt(3, 5800, 160)];
  const newer = [runAt(4, 2000, 10), runAt(5, 1900, 9), runAt(6, 1800, 11)];

  it("reports each side of the cut, so a tail that stopped is visible", () => {
    const split = wallByRecency([...older, ...newer], NOW, DAYS);
    expect(split.cutoffDays).toBe(3.5);
    expect(split.earlier.runs).toBe(3);
    expect(split.recent.runs).toBe(3);
    expect(split.earlier.p90).toBeGreaterThan(100);
    expect(split.recent.p90).toBeLessThan(15);
  });

  it("reads zeros, never NaN, for a side with no runs", () => {
    expect(wallByRecency(newer, NOW, DAYS).earlier).toMatchObject({ runs: 0, p50: 0, p90: 0 });
    expect(wallByRecency([], NOW, DAYS).recent).toMatchObject({ runs: 0, p50: 0, p90: 0 });
  });

  // A run the headline already drops must not reappear on either side, or the
  // two sides would stop adding up to the figure they are read against.
  it("counts the same runs the whole-window figure does", () => {
    const undated = { run: { id: 7 }, jobs: runAt(8, 100, 10).jobs };
    const sample = [...older, ...newer, undated];
    const split = wallByRecency(sample, NOW, DAYS);
    expect(split.recent.runs + split.earlier.runs).toBe(attributeWall(sample).runs);
    expect(split.recent.runs + split.earlier.runs).toBe(6);
  });
});

describe("selectGateSample (reused for sampling)", () => {
  it("drops action_required, cancelled and skipped runs", () => {
    const runs = ["action_required", "success", "cancelled", "failure", "skipped"].map(
      (conclusion, id) => ({ id, conclusion })
    );
    expect(selectGateSample(runs, 60).map((r) => r.conclusion)).toEqual(["success", "failure"]);
  });
});

describe("backlogNow", () => {
  it("is the median wait of jobs created in the last hour, counting still-queued jobs", () => {
    const now = new Date(at(60));
    const jobs = [
      job("old", -30, -20, -10), // created before the window
      job("a", 10, 12, 20), // waited 2
      job("b", 20, 30, 40), // waited 10
      job("c", 40, null, null, { conclusion: null }), // still queued: 20 so far
    ];
    expect(backlogNow(jobs, now)).toEqual({ jobs: 3, medianQueueMin: 10 });
  });

  it("ignores skipped and cancelled jobs, which never waited for a runner", () => {
    const now = new Date(at(60));
    const jobs = [
      job("skipped", 10, 10, 10, { conclusion: "skipped" }),
      job("cancelled", 10, null, 12, { conclusion: "cancelled" }),
      job("a", 20, 36, 40),
    ];
    expect(backlogNow(jobs, now)).toEqual({ jobs: 1, medianQueueMin: 16 });
  });
});

describe("summarizeDeploys", () => {
  const deployJob = (conclusion, completed, steps = []) => ({
    name: "Deploy API Services",
    conclusion,
    completed_at: at(completed),
    steps,
  });
  const waitFailed = {
    name: "Wait for CI",
    conclusion: "failure",
    completed_at: at(0),
    steps: [{ name: "Wait for CI workflow", conclusion: "failure" }],
  };

  it("measures lead time to the first successful deploy job at or after each push", () => {
    const runs = [
      // Push at 0 fails in Wait for CI; the push at 30 deploys both at 50.
      { id: 1, created_at: at(0), conclusion: "failure", jobs: [waitFailed] },
      { id: 2, created_at: at(30), conclusion: "success", jobs: [deployJob("success", 50)] },
    ];
    expect(summarizeDeploys(runs, new Date(at(60)))).toEqual({
      runs: 2,
      deployed: 1,
      leadP50: 20,
      leadP90: 50,
      failuresByStep: { "Wait for CI / Wait for CI workflow": 1 },
      undeployed: 0,
      oldestUndeployedMin: 0,
    });
  });

  it("does not count a workflow-level success whose deploy job was skipped", () => {
    const runs = [
      { id: 1, created_at: at(0), conclusion: "success", jobs: [deployJob("skipped", 5)] },
      { id: 2, created_at: at(10), conclusion: "failure", jobs: [waitFailed] },
    ];
    expect(summarizeDeploys(runs, new Date(at(100)))).toMatchObject({
      deployed: 0,
      leadP50: 0,
      undeployed: 2,
      oldestUndeployedMin: 100,
    });
  });
});

describe("verdictRows", () => {
  it("returns the target and control rows for runs created after the merge", () => {
    const later = {
      run: { id: 3, created_at: at(120) },
      jobs: [job("Test", 120, 120, 122), job("Lint", 120, 120, 121), job("CI Gate", 122, 122, 123)],
    };
    expect(verdictRows([runA, later], { since: at(60), job: "Test", control: "Lint" })).toEqual({
      since: at(60),
      events: [],
      runs: 1,
      target: expect.objectContaining({ name: "Test", n: 1, runP50: 2 }),
      control: expect.objectContaining({ name: "Lint", n: 1, runP50: 1 }),
    });
  });

  it("returns null rows when no run after the merge has the job", () => {
    expect(verdictRows([runA], { since: at(60), job: "Test", control: "Lint" })).toMatchObject({
      since: at(60),
      events: [],
      runs: 0,
      target: null,
      control: null,
    });
  });

  // THE TRAP THIS CLOSES, from the real repo: `--job "Deploy Preview"` read
  // `runs: 0` for FIVE consecutive fires and three of them recorded it as
  // "the job genuinely is not executing, which IS the narrowing working".
  // The job is a matrix job named `Deploy Preview (hospitality, @mbe/...)`,
  // so the name never matched and the window was never empty. A `runs: 0`
  // that cannot say WHICH of the three causes produced it is how a working
  // change gets scored, and nearly reverted, on no evidence at all.
  describe("tells the three causes of runs: 0 apart", () => {
    const matrixRun = {
      run: { id: 11, created_at: at(120), event: "pull_request" },
      jobs: [
        job("Deploy Preview (hospitality, @mbe/hospitality)", 120, 120, 122),
        job("Deploy Preview (marketing, @mbe/marketing)", 120, 120, 121),
        job("Detect Changed Apps", 120, 120, 121),
      ],
    };

    it("names the jobs that DID run when the target name is absent", () => {
      const v = verdictRows([matrixRun], { since: at(60), job: "Deploy Preview" });
      expect(v.runs).toBe(0);
      expect(v.target).toBeNull();
      expect(v.availableJobs).toEqual([
        "Deploy Preview (hospitality, @mbe/hospitality)",
        "Deploy Preview (marketing, @mbe/marketing)",
        "Detect Changed Apps",
      ]);
      expect(v.note).toMatch(/no job named "Deploy Preview"/);
      expect(v.note).toMatch(/availableJobs/);
    });

    it("says the listing was empty when no run reached the window", () => {
      const v = verdictRows([runA], { since: at(600), job: "Test" });
      expect(v.runs).toBe(0);
      expect(v.note).toMatch(/no runs/i);
      // Nothing ran, so there is no job list to offer.
      expect(v.availableJobs).toEqual([]);
    });

    it("says every job was skipped when runs exist but none executed", () => {
      const allSkipped = {
        run: { id: 12, created_at: at(120), event: "pull_request" },
        jobs: [job("Some Other Job", 120, null, null, { conclusion: "skipped" })],
      };
      const v = verdictRows([allSkipped], { since: at(60), job: "Deploy Preview" });
      expect(v.runs).toBe(0);
      expect(v.note).toMatch(/1 run/);
      expect(v.note).toMatch(/no job in them executed/);
    });

    // The cause the first implementation could not reach, and the one shape
    // most likely on a real workflow: `preview-deploy.yml`'s matrix is gated on
    // `Detect Changed Apps`, so a run touching no app runs the setup job and
    // SKIPS the preview jobs. The name is then already exact, `availableJobs`
    // is non-empty, and "copy the exact name from availableJobs" is advice for
    // the wrong problem — the same mis-diagnosis this whole change exists to
    // end.
    it("says the job is present but never executed, not that the name is wrong", () => {
      const gatedOff = {
        run: { id: 13, created_at: at(120), event: "pull_request" },
        jobs: [
          job("Detect Changed Apps", 120, 120, 121),
          job("Deploy Preview (hospitality, @mbe/hospitality)", 120, null, null, {
            conclusion: "skipped",
          }),
        ],
      };
      const v = verdictRows([gatedOff], {
        since: at(60),
        job: "Deploy Preview (hospitality, @mbe/hospitality)",
      });
      expect(v.runs).toBe(0);
      expect(v.note).toMatch(/never executed/);
      expect(v.note).toMatch(/skipped or cancelled/);
      // The remedy for a NAME mismatch must not be offered here.
      expect(v.note).not.toMatch(/matrix job is named/);
      expect(v.availableJobs).toEqual(["Detect Changed Apps"]);
    });

    it("treats a cancelled target the same way", () => {
      const cancelled = {
        run: { id: 14, created_at: at(120), event: "pull_request" },
        jobs: [
          job("Detect Changed Apps", 120, 120, 121),
          job("Deploy Preview", 120, 120, null, { conclusion: "cancelled" }),
        ],
      };
      const v = verdictRows([cancelled], { since: at(60), job: "Deploy Preview" });
      expect(v.note).toMatch(/never executed/);
      expect(v.note).not.toMatch(/matrix job is named/);
    });

    it("reports both causes when the target never ran and the control name is wrong", () => {
      const mixed = {
        run: { id: 15, created_at: at(120), event: "pull_request" },
        jobs: [
          job("Detect Changed Apps", 120, 120, 121),
          job("Deploy Preview", 120, null, null, { conclusion: "skipped" }),
        ],
      };
      const v = verdictRows([mixed], {
        since: at(60),
        job: "Deploy Preview",
        control: "Typo Job",
      });
      expect(v.note).toMatch(/never executed/);
      expect(v.note).toMatch(/no job named "Typo Job"/);
    });

    it("names a job once when --job and --control are the same absent name", () => {
      const v = verdictRows([runA], { since: at(-1), job: "Nope", control: "Nope" });
      expect(v.note).toMatch(/no job named "Nope" is among them/);
      expect(v.note).not.toMatch(/"Nope" or "Nope"/);
    });

    it("diagnoses an absent CONTROL too, since it reads the same as a control that never ran", () => {
      const v = verdictRows([matrixRun], {
        since: at(60),
        job: "Deploy Preview (hospitality, @mbe/hospitality)",
        control: "Deploy Preview",
      });
      expect(v.target).not.toBeNull();
      expect(v.control).toBeNull();
      expect(v.note).toMatch(/no job named "Deploy Preview"/);
    });

    it("adds no note or job list when both rows resolved", () => {
      const v = verdictRows([runA], { since: at(-1), job: "Test", control: "Lint" });
      expect(v.note).toBeUndefined();
      expect(v.availableJobs).toBeUndefined();
    });
  });

  // No non-ci.yml workflow has a `CI Gate`, so `criticalChain` returns [] and
  // every job scores 0 — indistinguishable from a measured "never critical",
  // which is the number STEP 1e screens rows on.
  it("reports criticalShare as null, not 0, when no run in the window has a CI Gate", () => {
    const gateless = {
      run: { id: 9, created_at: at(120), event: "workflow_dispatch" },
      jobs: [job("Hospitality E2E (shard 1)", 120, 120, 136)],
    };
    const v = verdictRows([gateless], { since: at(60), job: "Hospitality E2E (shard 1)" });
    expect(v.runs).toBe(1);
    expect(v.target.runP50).toBe(16);
    expect(v.target.criticalShare).toBeNull();
    expect(v.events).toEqual(["workflow_dispatch"]);
  });

  it("keeps a real criticalShare when the window does have a CI Gate", () => {
    const v = verdictRows([runA], { since: at(-1), job: "Test", control: "Lint" });
    expect(v.target.criticalShare).not.toBeNull();
    expect(typeof v.target.criticalShare).toBe("number");
  });
});

describe("verdictListing", () => {
  it("lists ci.yml filtered to pull_request runs, the window every wall statistic is defined over", () => {
    expect(verdictListing(CI_WORKFLOW, "2026-12-09")).toEqual({
      workflow: "ci.yml",
      query: "event=pull_request&created=>=2026-12-09",
    });
  });

  it("defaults to ci.yml and pull_request when neither is given", () => {
    expect(verdictListing(undefined, "2026-12-09")).toEqual({
      workflow: "ci.yml",
      query: "event=pull_request&created=>=2026-12-09",
    });
    expect(DEFAULT_EVENT).toBe("pull_request");
  });

  // The bug this pins: the hardcoded WORKFLOW FILE. Every listing read
  // `ci.yml`, so a job of any other workflow reported `runs: 0`.
  it("lists the named workflow instead of ci.yml, keeping the pull_request filter", () => {
    expect(verdictListing("apps-visual.yml", "2026-12-09")).toEqual({
      workflow: "apps-visual.yml",
      query: "event=pull_request&created=>=2026-12-09",
    });
  });

  // Measured 2026-12-10 over created=>=2026-12-09: apps-visual.yml lists 56
  // pull_request runs but 90 once its push arm is pooled, and that arm
  // PUBLISHES baselines while the pull_request arm COMPARES them. Dropping
  // the event filter for every non-ci workflow would mix the two in one
  // median that a verdict reads at a 10% threshold, so the filter STAYS.
  it("does NOT drop the pull_request filter merely because the workflow is not ci.yml", () => {
    for (const wf of ["apps-visual.yml", "preview-deploy.yml", "rialto-visual.yml"]) {
      expect(verdictListing(wf, "2026-12-09").query).toBe(
        "event=pull_request&created=>=2026-12-09"
      );
    }
  });

  // e2e.yml lists 0 pull_request runs (workflow_dispatch only, #10025) and
  // e2e-screenshots.yml 0 (push only), both measured 2026-12-10, so those
  // need an explicit opt-out rather than a silent one.
  it("drops the event filter only on an explicit --event any", () => {
    expect(verdictListing("e2e.yml", "2026-12-09", "any")).toEqual({
      workflow: "e2e.yml",
      query: "created=>=2026-12-09",
    });
  });

  it("takes an explicit event name", () => {
    expect(verdictListing("e2e.yml", "2026-12-09", "workflow_dispatch").query).toBe(
      "event=workflow_dispatch&created=>=2026-12-09"
    );
  });

  it("keeps the exact day filter for every workflow, so a verdict never scans the whole history", () => {
    // Asserted with toBe, not toContain: `toContain("created=>=...")` passes
    // unchanged with the fix reverted, because the buggy query contained it too.
    expect(verdictListing("e2e.yml", "2026-12-01", "any").query).toBe("created=>=2026-12-01");
    expect(verdictListing("apps-visual.yml", "2026-12-01").query).toBe(
      "event=pull_request&created=>=2026-12-01"
    );
  });
});

// Pinned at the PROCESS level, not just as a predicate: the two outcomes are
// asymmetric. `--workflow` without `--since` would otherwise list ci.yml and
// print a full report whose `wall`, `billed` and `deploys` are ci.yml's while
// the caller believes they are the named workflow's — a silently wrong number,
// which is worse than no number. The guard must run BEFORE any network call,
// so this test needs no `gh` and no fixtures.
describe("dev-speed-report CLI: --workflow requires --since", () => {
  it("exits non-zero and names the reason, without reaching the network", () => {
    const r = runCli(["--workflow", "e2e.yml"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("--workflow needs --since");
  });

  it("still rejects it when --json is asked for", () => {
    const r = runCli(["--workflow", "e2e.yml", "--json"]);
    expect(r.status).not.toBe(0);
    // The message, not just a non-zero status: an absent or unauthenticated
    // `gh` also exits non-zero, which would make this pass for the wrong reason.
    expect(r.stderr).toContain("--workflow needs --since");
  });

  // Naming a flag the operator never passed sends them to the wrong line of
  // their own command.
  it("names --event, not --workflow, when --event is the flag that was passed", () => {
    const r = runCli(["--event", "any"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("--event needs --since");
    expect(r.stderr).not.toContain("--workflow needs --since");
  });

  it("names both when both were passed", () => {
    expect(runCli(["--workflow", "e2e.yml", "--event", "any"]).stderr).toContain(
      "--workflow, --event needs --since"
    );
  });

  // A value-less flag would fall back to ci.yml / pull_request and print
  // `runs: 0`, the silent symptom this option exists to remove.
  it("rejects a flag whose value is missing or is itself a flag", () => {
    expect(
      runCli(["--since", "2026-12-09T00:00:00Z", "--job", "X", "--workflow"]).stderr
    ).toContain("--workflow needs a value");
    expect(
      runCli(["--since", "2026-12-09T00:00:00Z", "--job", "X", "--workflow", "--json"]).stderr
    ).toContain("--workflow needs a value");
    expect(runCli(["--since", "2026-12-09T00:00:00Z", "--job", "X", "--event"]).stderr).toContain(
      "--event needs a value"
    );
  });

  // The accepted combination is covered offline by the `verdictListing` unit
  // tests above: asserting it through the CLI would make a real `gh` call and
  // cost ~29s of CI on every run, which this routine exists to avoid.
});

// `events` was silently always `[]` until `event` was added to this projection,
// and reverting that one token leaves every other test green — the exact class
// of invisible regression the `events` field exists to prevent.
describe("RUN_PROJECTION", () => {
  it("projects every run field the verdict and sampler read", () => {
    for (const field of ["id", "conclusion", "run_attempt", "created_at", "event"]) {
      expect(RUN_PROJECTION).toContain(field);
    }
  });
});

describe("verdictSample", () => {
  // 150 eligible runs listed newest first, the newest 30 created at or after the merge.
  const listed = Array.from({ length: 150 }, (_, i) => ({
    id: i,
    conclusion: "success",
    created_at: at(-i),
  }));

  it("filters to runs created at or after since before striding the sample", () => {
    const sampled = verdictSample(listed, { since: at(-29), sample: 60 });
    expect(sampled.map((r) => r.id)).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });

  it("would under-count if sampled before filtering (the bug this pins)", () => {
    const sampledFirst = selectGateSample(listed, 60).filter(
      (r) => Date.parse(r.created_at) >= Date.parse(at(-29))
    );
    expect(sampledFirst.length).toBe(10);
  });
});

describe("renderMarkdown", () => {
  it("renders the header line and one bottleneck row per job", () => {
    const md = renderMarkdown({
      days: 7,
      wall: attributeWall([runA]),
      wallByRecency: wallByRecency([runA], Date.parse(at(0)), 7),
      jobs: summarizeJobs([runA], { now: Date.parse(at(0)), days: 7 }),
      backlog: { jobs: 0, medianQueueMin: 0 },
      deploys: null,
    });
    expect(md).toContain("window 7d · 1 PR runs · CI wall p50 15m p90 15m (queue 43% at p90)");
    // The headline p90 covers the whole window; the newest side says whether
    // that tail is still being produced.
    expect(md).toContain("newest 3.5d p50 15m p90 15m over 1 runs");
    // Each p90 is followed by the same p90 over the newest side, then the two
    // observation counts, so a row cannot be read as live without them.
    expect(md).toContain("| 1 | Test | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 4 | 100% | 1 | 1 |");
    expect(md).toContain("merge→deploy: not measured");
  });

  it("marks the newest columns as absent when no window was given", () => {
    const md = renderMarkdown({
      days: 7,
      wall: attributeWall([runA]),
      wallByRecency: wallByRecency([runA], Date.parse(at(0)), 7),
      jobs: summarizeJobs([runA]),
      backlog: { jobs: 0, medianQueueMin: 0 },
      deploys: null,
    });
    expect(md).toContain("| 1 | Test | 5 | - | 5 | - | 4 | - | 4 | - | 100% | 1 | - |");
  });

  /**
   * STEP 1e of the routine prompt keys its `ci-run` rank on the MEDIAN run time
   * and its `ci-queue` rule on the MEDIAN queue wait, so a table that prints only
   * the newest p90s cannot answer either question. Three of these four runs are
   * older than the cut and each queued 20 min and ran 20, while the one live run
   * queued 1 and ran 1: every pooled median sits in the retired regime at 20 and
   * every live one at 1, so the row ranks first on a cost nothing is paying.
   */
  it("prints each median beside the same median over the newest side of the window", () => {
    const stale = (id, start) => ({
      run: { id, created_at: at(start) },
      jobs: [
        job("Test", start, start + 20, start + 40),
        job("CI Gate", start + 40, start + 40, start + 40.5),
      ],
    });
    const live = {
      run: { id: 9, created_at: at(10_000) },
      jobs: [job("Test", 10_000, 10_001, 10_002), job("CI Gate", 10_002, 10_002, 10_002.5)],
    };
    const runs = [stale(2, 0), stale(3, 100), stale(4, 200), live];
    const md = renderMarkdown({
      days: 7,
      wall: attributeWall(runs),
      wallByRecency: wallByRecency(runs, Date.parse(at(10_000)), 7),
      jobs: summarizeJobs(runs, { now: Date.parse(at(10_000)), days: 7 }),
      backlog: { jobs: 0, medianQueueMin: 0 },
      deploys: null,
    });
    expect(md).toContain(
      "| Rank | Job | Median run (m) | Median run newest (m) | p90 run (m) | p90 run newest (m) | Median queue (m) | Median queue newest (m) | p90 queue (m) | p90 queue newest (m) | Critical path | n | n newest |"
    );
    // Every pooled statistic reads 20; every newest one reads 1.
    expect(md).toContain("| 1 | Test | 20 | 1 | 20 | 1 | 20 | 1 | 20 | 1 |");
  });
});

// GitHub's `actions/runs` listing stops at 1000 results however many runs
// exist, so `--days 7` can return a sample that starts well under 7 days back
// (measured 2026-12-02: exactly 1000 runs, oldest 4.61 d old against a
// 2026-11-25 `created=>=` floor). A fire that reads `window 7d` then reasons
// about runs the listing never returned, and takes the two recency sides for
// halves when the older one spanned 1.11 d against the newer one's 3.50 d.
describe("sampleCoveredDays", () => {
  const NOW = Date.parse(at(0));
  const DAYS = 7;

  it("reports the days the sample holds, not the days requested", () => {
    const truncated = [runAt(1, 4.61 * 1440, 10), runAt(2, 100, 10)];
    expect(sampleCoveredDays(truncated, NOW, DAYS)).toBeCloseTo(4.61, 2);
  });

  // Not capped at `days` on purpose: the `created=>=<day>` floor is a date, so
  // a report run late in the UTC day lists from up to 24 h before `now - days`
  // and the sample really does hold more than it asked for. Capping here would
  // understate the older side, which is `coveredDays - cutoffDays`.
  it("reports a span longer than requested when the date floor reaches back", () => {
    expect(sampleCoveredDays([runAt(1, 7.96 * 1440, 10)], NOW, DAYS)).toBeCloseTo(7.96, 2);
  });

  it("falls back to the requested days for an empty or undated sample", () => {
    expect(sampleCoveredDays([], NOW, DAYS)).toBe(DAYS);
    expect(sampleCoveredDays([{ run: {}, jobs: [] }], NOW, DAYS)).toBe(DAYS);
  });
});

describe("renderMarkdown window disclosure", () => {
  const report = (window) => ({
    days: 7,
    wall: attributeWall([runA]),
    wallByRecency: wallByRecency([runA], Date.parse(at(0)), 7),
    jobs: summarizeJobs([runA]),
    backlog: { jobs: 0, medianQueueMin: 0 },
    deploys: null,
    window,
  });

  // The older side's duration is stated, not left to be inferred as half of
  // `--days`: that inference is what the listing ceiling breaks.
  it("states the covered span, the ceiling and the older side's duration", () => {
    const md = renderMarkdown(
      report({
        requestedDays: 7,
        coveredDays: 4.6,
        oldestRun: at(-4.6 * 1440),
        listingCeilingHit: true,
      })
    );
    expect(md).toContain("sample covers 4.6d of 7d requested (listing ceiling hit)");
    expect(md).toContain("older side 1.1d");
  });

  // The branch the cap used to break: a sample reaching past `now - days`, where
  // the older side spans well over half of `--days`.
  it("states an older side longer than half the window when the sample reaches back", () => {
    const md = renderMarkdown(
      report({
        requestedDays: 7,
        coveredDays: 7.96,
        oldestRun: at(-7.96 * 1440),
        listingCeilingHit: false,
      })
    );
    expect(md).toContain("sample covers 8d of 7d requested, older side 4.5d");
  });

  it("says nothing about a ceiling it did not hit", () => {
    const md = renderMarkdown(
      report({ requestedDays: 7, coveredDays: 6.9, oldestRun: at(0), listingCeilingHit: false })
    );
    expect(md).toContain("sample covers 6.9d of 7d requested,");
    expect(md).not.toContain("listing ceiling hit");
  });

  // The ledger quotes the report's three header lines verbatim, so the
  // disclosure rides on the first line instead of adding a fourth.
  it("keeps the header at three lines", () => {
    const md = renderMarkdown(
      report({ requestedDays: 7, coveredDays: 4.6, oldestRun: at(0), listingCeilingHit: true })
    );
    expect(md.split("\n\n")[0].split("\n")).toHaveLength(3);
  });

  it("renders without a window block, for a caller that has none", () => {
    expect(renderMarkdown(report(undefined))).toContain("window 7d ·");
  });
});
