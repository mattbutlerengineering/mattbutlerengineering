import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const WORKFLOW = loadWorkflow("ci.yml");

/**
 * #13725: the vitest wrapper (turbo-boundaries.test.mjs) runs inside the
 * cacheable `@mbe/scripts#test:coverage` task, so a turbo cache hit can skip
 * it. The gate that counts is a bare, uncached step in a job CI Gate requires.
 */
describe("ci.yml turbo boundaries gate", () => {
  it("runs turbo boundaries as its own bare step in the static-checks job", () => {
    const step = getJob(WORKFLOW, "static-checks").steps.find(
      (s) => s.run?.trim() === "pnpm turbo boundaries"
    );
    expect(step?.if).toBe("${{ !cancelled() }}");
  });

  it("static-checks runs for every code PR and is required by ci-gate", () => {
    expect(getJob(WORKFLOW, "static-checks").if).toBe("needs.prepare.outputs.has_code == 'true'");
    expect(getJob(WORKFLOW, "ci-gate").needs).toContain("static-checks");
  });
});
