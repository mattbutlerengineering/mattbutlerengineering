import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/**
 * `docker/setup-buildx-action`'s post step removes the `docker-container`
 * builder it created, and that removal is the last thing `Container Checks`
 * does: measured at 45.8s on job 160032276888 (run 51765953450, 2026-12-25),
 * 11% of a 408s job, every second of it after the final smoke-boot had already
 * printed PASS. `cleanup: false` skips it.
 *
 * Nothing is weakened. The removal runs in the job's post phase, after every
 * hadolint lint, every Trivy scan, all three image builds and all three
 * smoke-boots have concluded, so it cannot change a verdict. The GHA layer
 * cache is exported by `docker buildx build` itself (`--cache-to type=gha` in
 * the build script), not by the post step, so skipping the removal keeps the
 * cache intact.
 *
 * It is safe only because this job runs on an ephemeral GitHub-hosted runner,
 * which is destroyed with the builder still on it. The guard below pins that:
 * if `containers` ever moves to a self-hosted runner, leaving the builder
 * behind would leak BuildKit state between jobs, and this test fails first.
 */
describe("ci.yml Container Checks does not spend its post phase removing the builder", () => {
  const steps = getJob(CI, "containers").steps;
  const buildx = steps.filter((s) => (s.uses ?? "").startsWith("docker/setup-buildx-action@"));

  it("sets up buildx exactly once", () => {
    expect(buildx).toHaveLength(1);
  });

  it("skips the post-step builder removal", () => {
    expect(buildx[0].with?.cleanup).toBe(false);
  });

  it("still runs on an ephemeral GitHub-hosted runner, so the builder is discarded with it", () => {
    expect(getJob(CI, "containers")["runs-on"]).toBe("ubuntu-latest");
  });
});
