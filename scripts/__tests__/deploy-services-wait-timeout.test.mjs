// `deploy-services.yml`'s `ci-gate` job (`Wait for CI`) exists to block the
// deploy on CI's `Build` check. Waiting is the whole of its work, and until
// #13812 nothing bounded that wait inside the job's own `timeout-minutes: 30`.
// So the JOB was killed, which concludes `cancelled` -- and a `cancelled` run
// is invisible: `summarizeDeploys` in scripts/dev-speed-report.mjs counts
// `failure` job conclusions into `failuresByStep`, and
// docs/runbooks/deploys-unhealthy.md keys on a failing step, so every stuck
// deploy read as an ordinary superseded run. Measured 2026-12-25: 14
// consecutive pushes to `main` went undeployed, oldest 168.9 min against a
// 23.2 min `leadP90`, while the report read `failuresByStep: {}`.
//
// `checks-discovery-timeout` cannot bound it, which is the trap this file
// exists to keep anyone from walking back into. Discovery is only the first
// phase, and once it has succeeded the action polls for the check to FINISH
// under no deadline of its own: of the 7 `Wait for CI` jobs that ran past
// 24.5 min since 2026-12-18, 6 had already found `Build` (job 159899020970
// logged `Checks queued: Build` 413 s in and was killed at 1800.5 s), so
// shortening discovery leaves them exactly as they were.
//
// The bound is therefore a step-level `timeout-minutes` on the wait step. Job
// start to step start measured 4-25 s over the newest 800 runs, so it must sit
// below the job cap with room to spare, and `checks-discovery-timeout` must not
// be shortened below it either, or discovery silently becomes the binding
// deadline again.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = load(
  readFileSync(new URL("../../.github/workflows/deploy-services.yml", import.meta.url), "utf8")
);
const ciGate = wf.jobs["ci-gate"];
const waitStep = (ciGate?.steps ?? []).find((s) => s.name === "Wait for CI workflow");

// The pinned action, by SHA. A swap to a fork or another action would carry
// none of the behaviour the rest of this file reasons about.
const WAIT_ACTION = "lewagon/wait-on-check-action@369769072fe522a3a8a85c03c96af1e5242a1994";
// Room for the job cap never to be the deadline that fires, given the 7-12 s
// of steps ahead of the wait plus the action's own setup and first poll.
const MIN_HEADROOM_MIN = 1;
// The floor the 60s default and the 600s bump both proved too small for (see
// the step's own comment). Guards against satisfying the bound by collapsing
// the window instead of fitting it inside the cap.
const MIN_WAIT_MIN = 20;
// The job cap as it stands. Pinned so the wait cannot be given room by raising
// it instead of by fitting inside it.
const JOB_CAP_MAX_MIN = 30;

describe("deploy-services.yml Wait for CI budgets", () => {
  it("still blocks on CI's Build check for this exact commit, with the pinned action", () => {
    expect(waitStep).toBeDefined();
    expect(waitStep.uses).toBe(WAIT_ACTION);
    expect(waitStep.with["check-name"]).toBe("Build");
    expect(waitStep.with.ref).toBe("${{ github.sha }}");
  });

  it("bounds the wait itself, so the job ends as failure rather than cancelled", () => {
    const stepCapMin = waitStep["timeout-minutes"];
    expect(Number.isFinite(stepCapMin)).toBe(true);
    expect(stepCapMin).toBeGreaterThanOrEqual(MIN_WAIT_MIN);
  });

  it("keeps the step bound strictly inside the job cap", () => {
    const jobCapMin = ciGate["timeout-minutes"];
    const stepCapMin = waitStep["timeout-minutes"];
    expect(Number.isFinite(jobCapMin)).toBe(true);
    expect(jobCapMin - stepCapMin).toBeGreaterThanOrEqual(MIN_HEADROOM_MIN);
    // The cap itself is pinned, because head-room bought by RAISING it is the
    // one move this routine may not make. Widening the wait means raising the
    // step bound against a fixed cap, which the assertion above still catches.
    expect(jobCapMin).toBeLessThanOrEqual(JOB_CAP_MAX_MIN);
  });

  it("never lets discovery become the binding deadline again", () => {
    // Discovery firing first would reinstate the pre-#13812 shape for the
    // "never appeared" case while still leaving "appeared but unfinished"
    // unbounded.
    const discoveryMin = Number(waitStep.with["checks-discovery-timeout"]) / 60;
    expect(Number.isFinite(discoveryMin)).toBe(true);
    expect(discoveryMin).toBeGreaterThanOrEqual(waitStep["timeout-minutes"]);
  });

  it("never lets the wait or its job be advisory", () => {
    expect(waitStep["continue-on-error"]).toBeUndefined();
    expect(ciGate["continue-on-error"]).toBeUndefined();
    // The only condition that may skip the wait is the circuit breaker.
    expect(waitStep.if).toBe("steps.circuit.outputs.blocked != 'true'");
  });

  it("never accepts a failed or absent Build as a reason to deploy", () => {
    // Both are the action's own escape hatches: `allowed-conclusions` would let
    // a red `Build` pass the gate, and `fail-on-no-checks: false` would let a
    // commit with no `Build` at all pass it. `skipped` is deliberately NOT
    // matched: it is half of the action's own default (`success,skipped`), so
    // rejecting it would fail the input that changes nothing. Whether a skipped
    // `Build` should block is a separate decision, not this change's.
    const allowed = waitStep.with["allowed-conclusions"];
    if (allowed !== undefined) {
      expect(String(allowed)).not.toMatch(/failure|cancelled|timed_out|neutral/);
    }
    const failOnNoChecks = waitStep.with["fail-on-no-checks"];
    if (failOnNoChecks !== undefined) {
      expect(String(failOnNoChecks)).not.toBe("false");
    }
  });

  it("has exactly one wait, so none can be left unbounded", () => {
    // A second `wait-on-check-action` step would sit outside every assertion
    // below and re-open the hole, since only the first one is inspected.
    const waits = ciGate.steps.filter((s) =>
      (s.uses ?? "").startsWith("lewagon/wait-on-check-action")
    );
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBe(waitStep);
  });

  it("keeps the poll frequent enough for the bound to mean anything", () => {
    // `wait-interval: 1800` would satisfy every assertion above and still time
    // out any `Build` not already finished at the first poll.
    const interval = Number(waitStep.with["wait-interval"]);
    expect(Number.isFinite(interval)).toBe(true);
    expect(interval).toBeLessThanOrEqual(60);
  });

  it("keeps the steps ahead of the wait inside the cap's head-room", () => {
    // A slow step inserted before the wait puts the job back over its cap with
    // the wait still inside its own bound, which is the pre-#13812 shape again.
    // Job start to step start measured 4-25 s, so the guard is that every step
    // ahead of the wait is one of the known cheap ones.
    const steps = ciGate.steps;
    const ahead = steps.slice(
      0,
      steps.findIndex((s) => s.name === "Wait for CI workflow")
    );
    expect(ahead.map((s) => s.name)).toEqual([
      "Checkout",
      "Check out the circuit-breaker state",
      "Check state",
      "Assess CI status for this commit",
      "Fail fast when no CI run will ever exist for this commit",
    ]);
  });

  it("still gates the deploy on this job", () => {
    expect(wf.jobs.deploy.needs).toEqual(["ci-gate"]);
    expect(wf.jobs.deploy.if).toBe("needs.ci-gate.outputs.blocked != 'true'");
  });
});
