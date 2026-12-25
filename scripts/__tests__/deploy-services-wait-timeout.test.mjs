// `deploy-services.yml`'s `Wait for CI` job polls for CI's `Build` check with
// `checks-discovery-timeout`, inside a job capped by `timeout-minutes`. Those
// two budgets were both 30 minutes, and the job's clock starts first: three
// checkouts, the circuit-breaker read and the CI-precondition assess step all
// run ahead of the wait. So the JOB was always killed before the ACTION could
// reach its own deadline.
//
// That difference is not cosmetic. A job killed by `timeout-minutes` concludes
// `cancelled`; the wait action reaching its deadline fails the step, so the job
// concludes `failure` with "the requested check was never run against this ref"
// in the log. Only the second is visible: `dev-speed-report.mjs`'s
// `failuresByStep` counts `failure` conclusions, the deploys-unhealthy runbook
// keys on a failing step, and a `cancelled` run looks like a superseded one.
//
// Measured 2026-12-25 (#13810): every one of the six `Wait for CI` jobs on a
// cancelled deploy run in the 6.8 days to 2026-12-25T06:58Z ran 30.2-30.3 min,
// i.e. the job cap, never the action's deadline -- while the same fire's report
// read `failuresByStep: {}` with 14 consecutive undeployed pushes to `main`.
//
// These tests pin the budget ordering: the action's discovery deadline must
// land strictly inside the job's cap, with room for the steps ahead of it.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = load(
  readFileSync(new URL("../../.github/workflows/deploy-services.yml", import.meta.url), "utf8")
);
const ciGate = wf.jobs["ci-gate"];
const waitStep = (ciGate?.steps ?? []).find((s) => s.name === "Wait for CI workflow");

// The steps ahead of the wait are three checkouts, a jq read and one `gh run
// list` + `gh api` round trip. Observed at 2-6 min under runner-queue
// congestion, so the wait needs at least that much slack to be the budget that
// actually binds.
const MIN_HEADROOM_MIN = 5;

describe("deploy-services.yml Wait for CI budgets", () => {
  it("still waits on CI's Build check for this exact commit", () => {
    expect(waitStep).toBeDefined();
    expect(waitStep.with["check-name"]).toBe("Build");
    expect(waitStep.with.ref).toBe("${{ github.sha }}");
  });

  it("gives the discovery deadline room to fire inside the job cap", () => {
    const jobCapMin = ciGate["timeout-minutes"];
    const discoveryMin = Number(waitStep.with["checks-discovery-timeout"]) / 60;

    expect(Number.isFinite(jobCapMin)).toBe(true);
    expect(Number.isFinite(discoveryMin)).toBe(true);
    // Strictly inside, so the action fails the step (`failure`) instead of the
    // job being killed (`cancelled`, invisible to every deploy-health reader).
    expect(jobCapMin - discoveryMin).toBeGreaterThanOrEqual(MIN_HEADROOM_MIN);
  });

  it("keeps a discovery window long enough for a congested CI queue", () => {
    // The floor the 60s default and the 600s bump both proved too small for
    // (see the step's own comment). Guards against "fix" by collapsing the
    // window instead of fitting it inside the cap.
    expect(Number(waitStep.with["checks-discovery-timeout"])).toBeGreaterThanOrEqual(1200);
  });

  it("never lets the wait be advisory", () => {
    expect(waitStep["continue-on-error"]).toBeUndefined();
  });
});
