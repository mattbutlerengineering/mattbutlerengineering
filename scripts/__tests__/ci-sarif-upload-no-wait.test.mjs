import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/**
 * The four `Upload Trivy SARIF` steps in `containers` are best-effort by
 * design: each carries `continue-on-error: true`, because the Trivy scan is
 * the gate and a failed Security-tab upload must never hold main red.
 *
 * `upload-sarif` uploads and THEN polls GitHub until the analysis finishes
 * processing. The upload is what publishes the alerts and it completes in
 * about a second; the poll only reports a processing error — an outcome
 * `continue-on-error: true` already swallows. So the wait cannot fail the job
 * and cannot change what is uploaded. Measured over 44 `Container Checks` runs
 * (#10009): the poll returned in ~6s on 43 of them and, on one, polled
 * `pending` for 158s × 4 steps before `Timed out waiting for analysis to
 * finish processing. Continuing.` — 632s that took `CI Gate` with it, because
 * the job then set the critical path by 487s.
 *
 * Keep the poll off so the dead time cannot come back. A future step that
 * wants to WAIT must also drop `continue-on-error`, or it is waiting for a
 * verdict nothing reads.
 */
describe("ci.yml SARIF uploads do not wait for processing", () => {
  const uploads = getJob(CI, "containers").steps.filter((s) =>
    (s.uses ?? "").startsWith("github/codeql-action/upload-sarif@")
  );

  it("covers all four container images", () => {
    expect(uploads).toHaveLength(4);
  });

  it.each(uploads.map((s) => [s.name, s]))("%s skips the processing poll", (_name, step) => {
    expect(step.with["wait-for-processing"]).toBe(false);
  });

  it.each(uploads.map((s) => [s.name, s]))(
    "%s stays best-effort, so no verdict is lost by not waiting",
    (_name, step) => {
      expect(step["continue-on-error"]).toBe(true);
    }
  );
});
