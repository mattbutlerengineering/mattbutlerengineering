import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const BUILD_SCRIPT = readFileSync(
  new URL("../ci/build-service-images.sh", import.meta.url),
  "utf8"
);

/**
 * `build-service-images.sh` asks for the GitHub Actions layer cache
 * (`--cache-from type=gha` / `--cache-to type=gha`), but it runs from a plain
 * `run:` step, and the runner hands `ACTIONS_RUNTIME_TOKEN` and
 * `ACTIONS_RESULTS_URL` only to JavaScript actions. Without them BuildKit has
 * no credential for the cache service, so the import finds nothing and the
 * export is discarded -- silently, because `--cache-to` carries
 * `ignore-error=true`.
 *
 * Measured on four `Container Checks` jobs across three branches on
 * 2026-12-25 (160096681439, 160090489293, 160088265378, 160083889391): every
 * one printed ZERO `importing cache manifest` lines and had exactly 20 CACHED
 * stages, which is the intra-run dedupe between the three concurrent builds on
 * the shared BuildKit instance, not a restore. Every run rebuilt all three
 * service images from source: three `pnpm install --frozen-lockfile` stages at
 * 63-69s each and build chains of 150-170s.
 *
 * Exporting the two variables into `GITHUB_ENV` from a first-party JS action
 * gives the later `run:` step the credential the cache backend needs. Nothing
 * is weakened: BuildKit layer-cache keys are content-addressed over the
 * Dockerfile instruction and the files each COPY reads, so a changed source
 * file invalidates its layer and everything after it. The images are still
 * built and still smoke-booted on every execution.
 */
describe("ci.yml Container Checks can authenticate to the GHA layer cache", () => {
  const steps = getJob(CI, "containers").steps;
  const names = steps.map((s) => s.name ?? s.uses ?? "");
  const authIndex = steps.findIndex((s) =>
    (s.with?.script ?? "").includes("ACTIONS_RUNTIME_TOKEN")
  );
  const buildIndex = names.indexOf("Build service images in parallel");

  it("still asks for the gha cache backend, so the credential has a consumer", () => {
    expect(BUILD_SCRIPT).toContain('--cache-from "type=gha,scope=${name}"');
    expect(BUILD_SCRIPT).toContain("type=gha,mode=max,scope=${name}");
  });

  it("exports both cache-service variables the backend reads", () => {
    expect(authIndex).toBeGreaterThanOrEqual(0);
    const script = steps[authIndex].with.script;
    expect(script).toContain("ACTIONS_RUNTIME_TOKEN");
    expect(script).toContain("ACTIONS_RESULTS_URL");
  });

  it("masks the runtime token so it cannot be printed by a later step", () => {
    expect(steps[authIndex].with.script).toContain("core.setSecret");
  });

  it("exports them from a first-party JS action, which is the only step kind the runner gives them to", () => {
    expect(steps[authIndex].uses ?? "").toMatch(/^actions\/github-script@/);
  });

  it("exports them before the build step that needs them", () => {
    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(authIndex).toBeLessThan(buildIndex);
  });
});
