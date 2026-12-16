/**
 * A CI re-run that turns `main` green strands the deploy that already read the
 * failed attempt.
 *
 * `deploy-services.yml`'s `Wait for CI` job polls the `Build` check run and
 * exits as soon as it sees a conclusion outside `success,skipped`. When
 * `revert-watchdog.yml`'s own `confirm-red` job then re-runs the failed jobs
 * (`gh run rerun --failed`) and attempt 2 is green, nothing re-triggers the
 * deploy: the commit stays on `main`, undeployed, until a later push happens
 * to touch a `deploy-services.yml` path.
 *
 * Measured over the 7 days to 2026-12-13: 2 of 167 `deploy-services.yml` runs
 * failed, both at `Wait for CI`, and both commits' `ci.yml` runs concluded
 * `success` on attempt 2 — 480261ee (run 48187268606) and cad14c5f (run
 * 49044979663, which read `Build: completed (failure)` at 00:31:17 while the
 * re-run that went green started at 00:31:52).
 *
 * The decision below is additive and fail-closed by construction: it only ever
 * asks for one more `deploy-services.yml` run, and that run re-reads the
 * circuit breaker and waits on `Build` itself, so a commit whose CI is really
 * red still deploys nothing.
 *
 * Refs #10009.
 */
import { describe, expect, it } from "vitest";
import { decideStrandedDeployRedispatch } from "../revert-watchdog.mjs";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const SHA = "cad14c5f35241547a1c65a69ac0bcc4a74fb4a8d";
const OTHER = "d1ff0471f6c5a4e1f0b2c3d4e5f60718293a4b5c";

/** The shape of the two measured strandings. */
const stranded = (overrides = {}) => ({
  ciConclusion: "success",
  ciRunAttempt: 2,
  headSha: SHA,
  mainHeadSha: SHA,
  deployRuns: [{ status: "completed", conclusion: "failure" }],
  ...overrides,
});

describe("decideStrandedDeployRedispatch (#10009)", () => {
  it("re-dispatches the deploy a re-run stranded", () => {
    expect(decideStrandedDeployRedispatch(stranded()).dispatch).toBe(true);
  });

  it("does nothing when CI did not conclude success", () => {
    for (const ciConclusion of ["failure", "cancelled", "timed_out", null]) {
      expect(decideStrandedDeployRedispatch(stranded({ ciConclusion })).dispatch).toBe(false);
    }
  });

  it("does nothing when CI went green on its first attempt", () => {
    // No re-run happened, so no deploy gate ever read a failed Build.
    expect(decideStrandedDeployRedispatch(stranded({ ciRunAttempt: 1 })).dispatch).toBe(false);
  });

  it("does nothing once main has moved past the commit", () => {
    // The newer head owns its own push-triggered deploy; deploying an older
    // ref would ship behind main.
    expect(decideStrandedDeployRedispatch(stranded({ mainHeadSha: OTHER })).dispatch).toBe(false);
  });

  it("does nothing when no deploy for the commit failed", () => {
    expect(decideStrandedDeployRedispatch(stranded({ deployRuns: [] })).dispatch).toBe(false);
    expect(
      decideStrandedDeployRedispatch({
        ...stranded(),
        deployRuns: [{ status: "completed", conclusion: "cancelled" }],
      }).dispatch
    ).toBe(false);
  });

  it("does nothing when a deploy for the commit already succeeded", () => {
    expect(
      decideStrandedDeployRedispatch({
        ...stranded(),
        deployRuns: [
          { status: "completed", conclusion: "failure" },
          { status: "completed", conclusion: "success" },
        ],
      }).dispatch
    ).toBe(false);
  });

  it("does nothing while a deploy for the commit is still running", () => {
    // Avoids queueing a second run behind one that may yet succeed;
    // deploy-services.yml's concurrency group does not cancel in progress.
    expect(
      decideStrandedDeployRedispatch({
        ...stranded(),
        deployRuns: [
          { status: "completed", conclusion: "failure" },
          { status: "in_progress", conclusion: null },
        ],
      }).dispatch
    ).toBe(false);
  });

  it("fails closed when either sha is unreadable", () => {
    for (const patch of [{ headSha: "" }, { mainHeadSha: null }, { headSha: undefined }]) {
      expect(decideStrandedDeployRedispatch(stranded(patch)).dispatch).toBe(false);
    }
  });

  it("always explains itself", () => {
    expect(decideStrandedDeployRedispatch(stranded()).reason).toBeTruthy();
    expect(decideStrandedDeployRedispatch(stranded({ ciRunAttempt: 1 })).reason).toBeTruthy();
  });
});

describe("revert-watchdog.yml runs the sweep on green main (#10009)", () => {
  const watchdog = loadWorkflow("revert-watchdog.yml");
  const step = getStep(getJob(watchdog, "on-success"), /stranded deploy/i);

  it("on-success carries the re-dispatch sweep", () => {
    expect(step).not.toBeNull();
    expect(step.run).toContain("redispatch-stranded-deploy");
  });

  it("the sweep runs only for a real workflow_run event", () => {
    // A workflow_dispatch asserts nothing about main being green, exactly as
    // the close-recovered sweep beside it.
    expect(step.if).toContain("workflow_run");
  });

  it("the sweep is not continue-on-error, so a failed sweep is visible", () => {
    expect(step["continue-on-error"]).toBeUndefined();
  });

  it("the workflow can dispatch a workflow, which the sweep needs", () => {
    expect(getJob(watchdog, "on-success").permissions.actions).toBe("write");
  });
});
