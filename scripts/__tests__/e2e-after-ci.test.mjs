import { describe, it, expect } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";
import { suitesForPaths, E2E_SUITE_FILTERS } from "../e2e-changed-suites.mjs";
import { describeResult, mapResultToState } from "../e2e-commit-status.mjs";

/**
 * Advisory E2E starts only after the push's `CI Gate` passes (#10025, parent
 * #10009). E2E needs PR code AND Auth0 secrets, so the design is: a tiny
 * `workflow_run` dispatcher that never touches PR code, and `e2e.yml` run by
 * `workflow_dispatch` on the branch ref (the same secrets context as a push to
 * a branch in this repo). No job waits on CI holding a runner.
 */
const DISPATCHER = loadWorkflow("e2e-after-ci.yml");
const E2E = loadWorkflow("e2e.yml");
const dispatch = getJob(DISPATCHER, "dispatch");

describe("e2e-after-ci.yml dispatcher", () => {
  it("triggers after CI completes so E2E does not starve CI Gate of runners (ADR-074)", () => {
    expect(Object.keys(DISPATCHER.on)).toEqual(["workflow_run"]);
    expect(DISPATCHER.on.workflow_run.workflows).toEqual(["CI"]);
    expect(DISPATCHER.on.workflow_run.types).toEqual(["completed"]);
  });

  it("runs only for a successful pull_request CI run from this repo (non-Dependabot)", () => {
    expect(normalise(dispatch.if)).toBe(
      "github.event.workflow_run.conclusion == 'success' && " +
        "github.event.workflow_run.event == 'pull_request' && " +
        "github.event.workflow_run.head_repository.full_name == github.repository && " +
        "github.event.workflow_run.actor.login != 'dependabot[bot]'"
    );
  });

  it("never checks out or runs PR code", () => {
    for (const step of dispatch.steps) {
      expect(step.uses ?? "").not.toMatch(/checkout/);
    }
    expect(jobRunText(dispatch)).not.toMatch(/git (checkout|clone|fetch)|pnpm|npm |npx/);
  });

  it("needs actions + statuses write and nothing else writable", () => {
    // pull-requests: read is the stale-head lookup (#11280). statuses: write is
    // the no-relevant-changes skip path, which publishes the suite statuses
    // e2e.yml's `changes` job would have published (#10009); the same write
    // `changes` and `exempt` already hold. Exact-match on purpose: any further
    // widening of this job's token has to change this line.
    expect(dispatch.permissions).toEqual({
      actions: "write",
      "pull-requests": "read",
      statuses: "write",
    });
    expect(DISPATCHER.permissions).toEqual({});
  });

  it("passes event fields through env, never interpolated into the shell", () => {
    expect(jobRunText(dispatch)).not.toContain("${{");
  });

  it("dispatches e2e.yml on the PR branch with the PR number and head SHA", () => {
    const run = jobRunText(dispatch);
    expect(run).toContain("gh workflow run e2e.yml");
    expect(run).toContain("--ref");
    expect(run).toContain("pr_number=");
    expect(run).toContain("head_sha=");
  });

  it("holds no runner waiting for CI", () => {
    expect(jobRunText(dispatch)).not.toMatch(/sleep|--watch|gh run watch/);
    expect(dispatch["timeout-minutes"]).toBeLessThanOrEqual(5);
  });
});

describe("e2e-after-ci.yml exempt job (required Hospitality E2E status, #9834)", () => {
  const exempt = getJob(DISPATCHER, "exempt");

  it("covers exactly the PRs the dispatcher skips: forks and Dependabot", () => {
    expect(normalise(exempt.if)).toBe(
      "github.event.workflow_run.conclusion == 'success' && " +
        "github.event.workflow_run.event == 'pull_request' && " +
        "(github.event.workflow_run.head_repository.full_name != github.repository || " +
        "github.event.workflow_run.actor.login == 'dependabot[bot]')"
    );
  });

  it("publishes a success `Hospitality E2E` status on the head SHA", () => {
    const run = jobRunText(exempt);
    expect(run).toContain("/statuses/");
    expect(run).toContain('context="Hospitality E2E"');
    expect(run).toContain("state=success");
    // statuses: write includes read, which the existing-status lookup needs.
    expect(exempt.permissions).toEqual({ statuses: "write" });
  });

  it("posts nothing when the SHA already carries a `Hospitality E2E` status", () => {
    expectChecksExistingStatusFirst(jobRunText(exempt), "$HEAD_SHA");
  });

  it("never checks out or runs PR code, and keeps event fields out of the shell", () => {
    for (const step of exempt.steps) expect(step.uses ?? "").not.toMatch(/checkout/);
    expect(jobRunText(exempt)).not.toMatch(/git (checkout|clone|fetch)|pnpm|npm |npx/);
    expect(jobRunText(exempt)).not.toContain("${{");
  });
});

/**
 * A `GITHUB_TOKEN`-dispatched CI run fires no `workflow_run` (measured
 * 2026-12-07: no e2e-after-ci.yml run followed CI runs 47854163729,
 * 47762554404, 47706843421), so its PR (#11264 and other automation PRs) got
 * no `Hospitality E2E` status. ci.yml's own `e2e-dispatch` job covers every
 * dispatched CI run; e2e-after-ci.yml keeps pull_request runs only.
 */
describe("ci.yml e2e-dispatch job (dispatched CI runs, #9834)", () => {
  const CI = loadWorkflow("ci.yml");
  const job = getJob(CI, "e2e-dispatch");

  it("runs only after a green CI Gate on a dispatched run of a branch other than main", () => {
    expect(job.needs).toEqual(["ci-gate"]);
    expect(normalise(job.if)).toBe(
      // `!cancelled()` replaces the implicit success(), which would skip this
      // job whenever any ancestor of ci-gate was skipped (a11y-attribution
      // always is on a dispatched run).
      "!cancelled() && " +
        "github.event_name == 'workflow_dispatch' && " +
        "needs.ci-gate.result == 'success' && " +
        "startsWith(github.ref, 'refs/heads/') && " +
        "github.ref != 'refs/heads/main'"
    );
  });

  it("has only the permissions it uses", () => {
    expect(job.permissions).toEqual({
      actions: "write",
      "pull-requests": "read",
      statuses: "write",
    });
  });

  it("never checks out or runs branch code, and keeps event fields out of the shell", () => {
    for (const step of job.steps) expect(step.uses ?? "").not.toMatch(/checkout/);
    expect(jobRunText(job)).not.toMatch(/git (checkout|clone|fetch)|pnpm|npm |npx/);
    expect(jobRunText(job)).not.toContain("${{");
  });

  it("acts only when the branch has an open PR into main", () => {
    const find = getStep(job, "Find the open PR into main");
    expect(find.run).toContain("/pulls");
    expect(find.run).toContain("state=open");
    expect(find.run).toContain("base=main");
    for (const step of job.steps.slice(1)) {
      expect(step.if).toContain("steps.pr.outputs.number != ''");
    }
  });

  it("dispatches real E2E with the PR number and head SHA, except Dependabot branches", () => {
    const step = getStep(job, "Dispatch e2e.yml on the branch");
    expect(normalise(step.if)).toBe(
      "steps.pr.outputs.number != '' && !startsWith(github.ref, 'refs/heads/dependabot/')"
    );
    expect(step.run).toContain("gh workflow run e2e.yml");
    expect(step.run).toContain('--ref "$BRANCH"');
    expect(step.run).toContain('pr_number="$PR_NUMBER"');
    expect(step.run).toContain('head_sha="$HEAD_SHA"');
    expect(step.env.HEAD_SHA).toBe("${{ github.sha }}");
  });

  it("gives Dependabot branches an exempt status only when none exists", () => {
    const step = getStep(job, "Publish exempt Hospitality E2E status");
    expect(normalise(step.if)).toBe(
      "steps.pr.outputs.number != '' && startsWith(github.ref, 'refs/heads/dependabot/')"
    );
    expect(step.run).toContain('context="Hospitality E2E"');
    expect(step.run).toContain("state=success");
    expectChecksExistingStatusFirst(step.run, "$HEAD_SHA");
  });

  it("holds no runner waiting", () => {
    expect(jobRunText(job)).not.toMatch(/sleep|--watch|gh run watch/);
    expect(job["timeout-minutes"]).toBeLessThanOrEqual(5);
  });
});

describe("e2e.yml runs after CI Gate, by dispatch", () => {
  it("has no pull_request or pull_request_target trigger", () => {
    expect(E2E.on.pull_request).toBeUndefined();
    expect(E2E.on.pull_request_target).toBeUndefined();
    expect(E2E.on.workflow_dispatch).toBeDefined();
  });

  it("takes the PR number, head SHA, and optional full_suite override as dispatch inputs", () => {
    const { inputs } = E2E.on.workflow_dispatch;
    expect(Object.keys(inputs)).toEqual(["pr_number", "head_sha", "full_suite"]);
    for (const input of Object.values(inputs)) expect(input.required).toBe(false);
  });

  it("reads nothing from a pull_request event", () => {
    const text = JSON.stringify(E2E);
    expect(text).not.toContain("github.event.pull_request");
    expect(text).not.toContain("github.head_ref");
  });

  it("cancels the older dispatched run for the same PR", () => {
    const text = loadWorkflowText();
    expect(text).toMatch(
      /^concurrency:\n {2}group: e2e-\$\{\{ inputs\.pr_number \|\| github\.ref \}\}\n {2}cancel-in-progress: true$/m
    );
  });

  it("diffs the dispatched ref against main in the changes job", () => {
    const changes = getJob(E2E, "changes");
    expect(getStep(changes, "Detect changed suites").run).toContain("e2e-changed-suites.mjs diff");
    expect(changes.steps[0].with["fetch-depth"]).toBe(0);
  });

  it("publishes error, not a stuck pending, when the run is cancelled", () => {
    const result = getJob(E2E, "hospitality-e2e-result");
    expect(result.if).toContain("always()");
    expect(result.if).not.toContain("!cancelled()");
    expect(mapResultToState("cancelled")).toBe("error");
  });

  it("publishes a commit status per suite on the head SHA", () => {
    const publishers = [
      ["changes", "Publish pending and skipped suite statuses"],
      ["hospitality-e2e-result", "Publish Hospitality E2E commit status"],
      ["marketing-e2e", "Publish Marketing E2E commit status"],
      ["gen-e2e", "Publish Gen E2E commit status"],
    ];
    for (const [jobId, stepName] of publishers) {
      const job = getJob(E2E, jobId);
      expect(job.permissions.statuses, jobId).toBe("write");
      const step = getStep(job, stepName);
      expect(step.run, jobId).toContain("e2e-commit-status.mjs");
      expect(step.run, jobId).toContain("/statuses/");
      expect(step.env.SHA, jobId).toBe("${{ inputs.head_sha }}");
    }
  });
});

describe("e2e-changed-suites", () => {
  it("un-skips only the suites a path touches", () => {
    expect(suitesForPaths(["apps/marketing/src/a.tsx"])).toEqual({
      hospitality: false,
      marketing: true,
      gen: false,
    });
    expect(suitesForPaths(["services/users/src/x.ts"]).hospitality).toBe(true);
    expect(suitesForPaths(["docs/readme.md"])).toEqual({
      hospitality: false,
      marketing: false,
      gen: false,
    });
  });

  it("un-skips everything on a rialto change and on its own workflows", () => {
    expect(Object.values(suitesForPaths(["packages/rialto/src/a.ts"]))).toEqual([true, true, true]);
    expect(Object.values(suitesForPaths([".github/workflows/e2e.yml"]))).toEqual([
      true,
      true,
      true,
    ]);
    expect(Object.values(suitesForPaths([".github/workflows/e2e-after-ci.yml"]))).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("matches exact files exactly, not as prefixes", () => {
    expect(suitesForPaths(["scripts/check-endpoint.mjs.bak"]).hospitality).toBe(false);
    expect(suitesForPaths(["scripts/check-endpoint.mjs"]).hospitality).toBe(true);
  });

  it("covers the per-suite filters", () => {
    expect(Object.keys(E2E_SUITE_FILTERS)).toEqual(["hospitality", "marketing", "gen"]);
  });
});

describe("e2e-commit-status", () => {
  it("maps results to commit-status states, failing closed", () => {
    expect(mapResultToState("success")).toBe("success");
    expect(mapResultToState("failure")).toBe("failure");
    expect(mapResultToState("pending")).toBe("pending");
    expect(mapResultToState("skipped")).toBe("success");
    expect(mapResultToState("cancelled")).toBe("error");
    expect(mapResultToState("")).toBe("error");
    expect(mapResultToState("mystery")).toBe("error");
  });

  it("describes skipped suites as skipped, not passed", () => {
    expect(describeResult("Gen", "skipped")).toBe("Gen E2E skipped: no relevant changes");
    expect(describeResult("Gen", "skipped", "subset: 3/8 specs")).toBe(
      "Gen E2E skipped: no relevant changes"
    );
    expect(describeResult("Gen", "failure")).toBe("Gen E2E failed");
    expect(describeResult("Hospitality", "success", "subset: 17/90 specs")).toBe(
      "Hospitality E2E passed (subset: 17/90 specs)"
    );
    expect(describeResult("Hospitality", "success", "x".repeat(200)).length).toBeLessThanOrEqual(
      140
    );
  });
});

import { readFileSync } from "node:fs";
function loadWorkflowText() {
  return readFileSync(new URL("../../.github/workflows/e2e.yml", import.meta.url), "utf8");
}

function normalise(text) {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Statuses attach to a SHA, so an exempt success must never land on a SHA
 * that already has a `Hospitality E2E` status (it could mask a failure). The
 * lookup runs, and exits before any POST, when one exists.
 */
function expectChecksExistingStatusFirst(run, shaVar) {
  const lookup = run.indexOf(`/commits/${shaVar}/statuses`);
  const post = run.indexOf("-X POST");
  expect(lookup).toBeGreaterThanOrEqual(0);
  expect(post).toBeGreaterThan(lookup);
  expect(run).toContain('select(.context == "Hospitality E2E")');
  const guard = run.slice(lookup, post);
  expect(guard).toMatch(/exit 0/);
}
