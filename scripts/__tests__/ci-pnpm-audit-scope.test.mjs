import { describe, expect, it } from "vitest";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

describe("ci.yml pnpm audit scoping (ADR-074, #13166)", () => {
  it("exports has_dep_changes from prepare", () => {
    expect(CI.jobs.prepare.outputs.has_dep_changes).toBe(
      "${{ steps.filter.outputs.has_dep_changes }}"
    );
  });

  it("skips on schedule, runs unconditionally on non-PR events, and diffs dependency inputs on PRs", () => {
    const filter = getStep(getJob(CI, "prepare"), /Check for code changes/);
    const run = filter.run;

    const scheduleBlock =
      run.split('if [ "$EVENT_NAME" = "schedule" ]; then')[1]?.split("exit 0")[0] ?? "";
    expect(scheduleBlock).toContain("has_dep_changes=false");

    const nonPrBlock =
      run.split('if [ "$EVENT_NAME" != "pull_request" ]; then')[1]?.split("exit 0")[0] ?? "";
    expect(nonPrBlock).toContain("has_dep_changes=true");

    for (const input of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "':(glob)**/package.json'",
      "patches/",
      ".npmrc",
    ]) {
      expect(run).toContain(input);
    }
    expect(run).toMatch(/DEP_CHANGES=\$\(git diff --name-only --no-renames .*DEP_AUDIT_PATHS/);
  });

  it("gates Run pnpm audit (network-resilient) on !cancelled() && has_dep_changes == 'true'", () => {
    const step = getStep(getJob(CI, "build"), "Run pnpm audit (network-resilient)");
    expect(step.if).toContain("!cancelled()");
    expect(step.if).toContain("needs.prepare.outputs.has_dep_changes == 'true'");
  });
});
