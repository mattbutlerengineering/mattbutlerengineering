import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const CONTAINERS = getJob(CI, "containers");

/** The three service images `Container Checks` builds and smoke-boots (#13104). */
const SERVICES = [
  { service: "users", dockerfile: "services/users/Dockerfile", tag: "mbe-users-smoke:ci" },
  {
    service: "reservations",
    dockerfile: "services/reservations/Dockerfile",
    tag: "mbe-reservations-smoke:ci",
  },
  { service: "agent", dockerfile: "services/agent/Dockerfile", tag: "mbe-agent-smoke:ci" },
];

/**
 * #13104 added a real `docker buildx build` plus smoke-boot for each of the
 * three service Dockerfiles, as three sequential steps in one job. Measured on
 * the two newest `Container Checks` runs of 2026-12-25 (jobs 159880588012 and
 * 159876668557), the builds alone were 92+111+192 = 395s and 69+82+145 = 296s,
 * i.e. 81% of a job whose `runP50` went 0.9 -> 6.9 min across the change. That
 * job carries `criticalShare` 0.53 and a 7.9 min `queueP90`, which together put
 * push-to-`CI Gate` `wall.p90` at 16.4 min, over ADR-036's
 * `CI_PUSH_TO_GATE_P90_MAX_MIN` of 15.
 *
 * The three builds share nothing but the runner: separate Dockerfiles,
 * separate tags, separate `type=gha` cache scopes, no build consuming
 * another's output. Serialising them wastes the runner's other cores while
 * each build's `pnpm install` waits on the network. So they run concurrently
 * in one step, and the smoke-boots stay one step per service.
 *
 * What this test protects is coverage, not speed: every Dockerfile is still
 * built, every image is still booted, and every assertion that failed the job
 * before still fails it. A build that is dropped from the parallel step, or a
 * smoke-boot that stops asserting, is the regression this pins.
 */
describe("ci.yml Container Checks builds the three service images in parallel", () => {
  const steps = CONTAINERS.steps;
  const buildStep = steps.find((s) => s.name === "Build service images in parallel");

  it("has one build step covering all three images, not one step per image", () => {
    expect(buildStep).toBeDefined();
    const perImageBuildSteps = steps.filter(
      (s) => (s.run ?? "").includes("docker buildx build") && s !== buildStep
    );
    expect(perImageBuildSteps).toEqual([]);
  });

  it.each(SERVICES)(
    "still builds $dockerfile with its own gha cache scope",
    ({ service, dockerfile, tag }) => {
      const run = buildStep.run;
      expect(run).toContain(`-f ${dockerfile}`);
      expect(run).toContain(`-t ${tag}`);
      expect(run).toContain(`--cache-from type=gha,scope=${service}`);
      expect(run).toContain(`--cache-to type=gha,mode=max,scope=${service},ignore-error=true`);
    }
  );

  it("backgrounds the builds and waits on every one of them", () => {
    const run = buildStep.run;
    // Three backgrounded builds, and a `wait` per build whose status is read.
    expect(run.match(/docker buildx build/g)).toHaveLength(3);
    expect(run.match(/^\s*wait "\$\{?\w+\}?"/gm) ?? []).toHaveLength(3);
  });

  it("fails the step when any one build fails", () => {
    expect(buildStep.run).toMatch(/exit 1/);
    expect(buildStep.run).toContain("set -euo pipefail");
  });

  it.each(SERVICES)("smoke-boots $service in its own step", ({ service, tag }) => {
    const boot = steps.find((s) => s.name === `Smoke-boot ${service} container`);
    expect(boot).toBeDefined();
    const run = boot.run;
    expect(run).toContain(`docker run --rm`);
    expect(run).toContain(tag);
    // The three assertions that make the boot a gate, unchanged by #13104.
    expect(run).toContain("timed out after 20s");
    expect(run).toContain(
      "ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|Cannot find module|Cannot find package|PrismaClientInitializationError|SyntaxError|ReferenceError"
    );
    expect(run).toContain("Missing SENTRY_DSN in production");
  });

  it("keeps the reservations smoke-boot's token placeholders", () => {
    const boot = steps.find((s) => s.name === "Smoke-boot reservations container");
    expect(boot.run).toContain("MANAGE_TOKEN_SECRET=ci-smoke-placeholder");
    expect(boot.run).toContain("UNSUBSCRIBE_TOKEN_SECRET=ci-smoke-placeholder");
  });

  it("runs the build and every smoke-boot unless the job was cancelled", () => {
    const names = [
      "Build service images in parallel",
      ...SERVICES.map((s) => `Smoke-boot ${s.service} container`),
    ];
    for (const name of names) {
      expect(steps.find((s) => s.name === name).if).toBe("${{ !cancelled() }}");
    }
  });
});
