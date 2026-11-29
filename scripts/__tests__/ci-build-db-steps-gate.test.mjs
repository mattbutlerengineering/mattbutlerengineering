/**
 * Build's Postgres block runs only when the diff can change its result.
 *
 * `Apply migrations`, `Verify schema is in sync`, the owner-role provisioning
 * and the RLS integration suites read `services/*`/prisma, `infrastructure/`,
 * `packages/`, `scripts/` and the lockfile — never anything under `apps/`.
 * Measured on the 7 newest apps-only PR runs the block is 31s of a 154s Build
 * job (38s median across 9 consecutive PR runs), spent proving properties the
 * diff cannot have touched.
 *
 * `has_backend` is the narrowest sound filter: false only when every changed
 * file is under `apps/` or is documentation, so every input the block actually
 * reads still triggers it. It is NOT an exemption — a push to main sets it
 * true unconditionally, so the block still runs on every merge, and a PR that
 * touches one byte outside `apps/` runs it too.
 *
 * Refs #10009.
 */
import { describe, it, expect } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/** The Build steps whose outcome depends only on paths outside `apps/`. */
const DB_STEPS = [
  /^Apply migrations$/,
  /^Verify schema is in sync$/,
  /^Provision a non-superuser table-owner role/,
  /^Apply reservations migrations as the owner role$/,
  /^Run RLS integration suites against the owner role$/,
];

describe("ci.yml Build Postgres block gating (#10009)", () => {
  it("prepare publishes has_backend", () => {
    expect(CI.jobs.prepare.outputs.has_backend).toBeDefined();
  });

  it("a push to main gets has_backend=true, so every merge still runs the block", () => {
    const filter = getStep(getJob(CI, "prepare"), /Check for code changes/);
    const nonPr = filter.run.split('if [ "$EVENT_NAME" != "pull_request" ]; then')[1] ?? "";
    expect(nonPr.split("exit 0")[0]).toContain("has_backend=true");
  });

  it("has_backend ignores only apps/ and documentation, so every input it reads still fires", () => {
    const filter = getStep(getJob(CI, "prepare"), /Check for code changes/);
    const line = filter.run
      .split("\n")
      .find((l) => l.includes("BACKEND_CHANGES=") && l.includes("git diff"));
    expect(line).toBeDefined();
    for (const exclusion of ["':!apps/'", "':!*.md'", "':!docs/'", "':!*.png'"]) {
      expect(line).toContain(exclusion);
    }
    // Any further exclusion would hide a path the block reads.
    expect(line.match(/':!/g)).toHaveLength(4);
  });

  it.each(DB_STEPS)("%s runs only when has_backend is true", (name) => {
    const step = getStep(getJob(CI, "build"), name);
    expect(step).not.toBeNull();
    expect(step.if).toContain("needs.prepare.outputs.has_backend == 'true'");
    // Still fail-closed on an earlier step's failure, as before.
    expect(step.if).toContain("!cancelled()");
  });

  it("the ran-not-skipped prover stays keyed to the RLS step's own outcome", () => {
    const step = getStep(getJob(CI, "build"), /Prove the suites actually ran/);
    expect(step.if).toContain("steps.rls-run.outcome == 'success'");
  });
});
