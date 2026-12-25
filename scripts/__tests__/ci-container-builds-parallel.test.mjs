import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const CONTAINERS = getJob(CI, "containers");
const steps = CONTAINERS.steps;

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

const BUILD_STEP_NAME = "Build service images in parallel";
const bootStepName = (service) => `Smoke-boot ${service} container`;
const stepNamed = (name) => steps.find((s) => s.name === name);

/**
 * #13104 added a real `docker buildx build` plus smoke-boot for each of the
 * three service Dockerfiles, as three sequential steps in one job. Measured on
 * the two newest `Container Checks` runs of 2026-12-25 (jobs 159880588012 and
 * 159876668557), the builds alone were 92+111+192 = 395s and 69+82+145 = 296s,
 * i.e. 81% of a job whose `runP50` went 0.9 -> 6.9 min across the change. That
 * job carries `criticalShare` 0.53 and a 7.9 min `queueP90`, which together put
 * push-to-`CI Gate` `wall.p90` at 16.4 min, over ADR-036's
 * `CI_PUSH_TO_GATE_P90_MAX_MIN` of 15 (#13779).
 *
 * The three builds share nothing but the runner: separate Dockerfiles,
 * separate tags, separate `type=gha` cache scopes, no build consuming
 * another's output. So they run concurrently in one step, and the smoke-boots
 * stay one step per service.
 *
 * What this test protects is the GATE, not the speed-up. It asserts the
 * structure (every Dockerfile still built, every assertion string still
 * present) AND, because structure alone passed against eight separate
 * weakenings of this job under review, it EXECUTES the step bodies verbatim
 * against a stub `docker` and asserts they still fail on the inputs that
 * failed them before: any one build failing, any combination failing, a
 * container that boots clean, and a container that cannot resolve its modules.
 */
describe("ci.yml Container Checks builds the three service images in parallel", () => {
  const tmpDirs = [];
  afterAll(() => {
    for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * A scratch workspace holding the step's `run:` body verbatim and a stub
   * `docker` on `PATH`. The stub records its own start and end so a caller can
   * prove the three builds overlapped, and exits non-zero for any service
   * named in `FAIL_SERVICES`.
   */
  function harness(stepName) {
    const dir = mkdtempSync(join(tmpdir(), "ci-containers-"));
    tmpDirs.push(dir);

    writeFileSync(join(dir, "step.sh"), stepNamed(stepName).run);

    // `buildx build` is given `-t <tag>`, `docker run` the bare tag, so the
    // service name is read off whichever `mbe-<service>-smoke:ci` argument
    // appears. BOOT_STATUS/BOOT_OUTPUT drive the smoke-boot cases.
    const stub = `#!/usr/bin/env bash
set -uo pipefail
service="unknown"
for arg in "$@"; do
  case "$arg" in
    mbe-*-smoke:ci) service="\${arg#mbe-}"; service="\${service%-smoke:ci}" ;;
  esac
done
echo "START $service" >> "$TRACE_FILE"
sleep "\${SLEEP_SECS:-1}"
printf '%s\\n' "\${BOOT_OUTPUT:-stub output for $service}"
echo "END $service" >> "$TRACE_FILE"
for failing in \${FAIL_SERVICES:-}; do
  if [ "$failing" = "$service" ]; then
    echo "stub failure for $service" >&2
    exit "\${FAIL_STATUS:-1}"
  fi
done
exit "\${BOOT_STATUS:-0}"
`;
    writeFileSync(join(dir, "docker"), stub);
    chmodSync(join(dir, "docker"), 0o755);

    return dir;
  }

  /** Run the extracted step as GitHub would: `bash` over the `run:` body. */
  function runStep(dir, env = {}) {
    const traceFile = join(dir, "trace.log");
    writeFileSync(traceFile, "");
    try {
      const stdout = execFileSync("bash", ["step.sh"], {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          TRACE_FILE: traceFile,
          // Only the concurrency case needs the stub to take measurable time.
          SLEEP_SECS: "0",
          ...env,
        },
      });
      return { status: 0, stdout, trace: readFileSync(traceFile, "utf8") };
    } catch (error) {
      return {
        status: error.status ?? 1,
        stdout: `${error.stdout ?? ""}${error.stderr ?? ""}`,
        trace: readFileSync(traceFile, "utf8"),
      };
    }
  }

  describe("structure", () => {
    it("has one build step covering all three images, not one step per image", () => {
      expect(stepNamed(BUILD_STEP_NAME)).toBeDefined();
      const strays = steps.filter(
        (s) => (s.run ?? "").includes("docker buildx build") && s.name !== BUILD_STEP_NAME
      );
      expect(strays).toEqual([]);
    });

    it.each(SERVICES)(
      "still builds $dockerfile with its own gha cache scope",
      ({ service, dockerfile, tag }) => {
        const run = stepNamed(BUILD_STEP_NAME).run;
        expect(run).toContain(`-f ${dockerfile}`);
        expect(run).toContain(`-t ${tag}`);
        expect(run).toContain(`--cache-from type=gha,scope=${service}`);
        expect(run).toContain(`--cache-to type=gha,mode=max,scope=${service},ignore-error=true`);
      }
    );

    it("backgrounds every build rather than running them in sequence", () => {
      const run = stepNamed(BUILD_STEP_NAME).run;
      expect(run.match(/docker buildx build/g)).toHaveLength(3);
      // One trailing `&` per build, and one `wait` per captured pid.
      expect(run.match(/^\s+\. >\w+-build\.log 2>&1 &$/gm) ?? []).toHaveLength(3);
      expect(run.match(/^\s*wait "\$\w+_pid"/gm) ?? []).toHaveLength(3);
    });

    it("runs the build and every smoke-boot unless the job was cancelled", () => {
      for (const name of [BUILD_STEP_NAME, ...SERVICES.map((s) => bootStepName(s.service))]) {
        expect(stepNamed(name).if).toBe("${{ !cancelled() }}");
      }
    });

    it("lets no build or smoke-boot failure be swallowed", () => {
      for (const name of [BUILD_STEP_NAME, ...SERVICES.map((s) => bootStepName(s.service))]) {
        const step = stepNamed(name);
        expect(step["continue-on-error"]).toBeUndefined();
        expect(step.run).toContain("set -euo pipefail");
      }
    });

    it("replays the buffered build logs when the job fails or is cancelled", () => {
      // Concurrent builds are buffered to files, so a hang that trips
      // `timeout-minutes` would otherwise print no build log at all.
      const replay = stepNamed("Replay container build logs on failure");
      expect(replay).toBeDefined();
      expect(replay.if).toBe("${{ failure() || cancelled() }}");
      for (const { service } of SERVICES) {
        expect(replay.run).toContain(`${service}`);
      }
      expect(replay.run).toContain("-build.log");
    });

    it.each(SERVICES)("keeps $service's smoke-boot assertions", ({ service, tag }) => {
      const run = stepNamed(bootStepName(service)).run;
      expect(run).toContain("docker run --rm");
      expect(run).toContain(tag);
      expect(run).toContain("timed out after 20s");
      expect(run).toContain("timeout 20 docker run");
      expect(run).toContain('$STATUS" -eq 124');
      expect(run).toContain(
        "ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|Cannot find module|Cannot find package|PrismaClientInitializationError|SyntaxError|ReferenceError"
      );
      expect(run).toContain("Missing SENTRY_DSN in production");
    });

    it("keeps the reservations smoke-boot's token placeholders", () => {
      const run = stepNamed(bootStepName("reservations")).run;
      expect(run).toContain("MANAGE_TOKEN_SECRET=ci-smoke-placeholder");
      expect(run).toContain("UNSUBSCRIBE_TOKEN_SECRET=ci-smoke-placeholder");
    });
  });

  describe("the build step, executed against a stub docker", () => {
    it("passes when all three builds succeed, and reports each one", () => {
      const dir = harness(BUILD_STEP_NAME);
      const { status, stdout } = runStep(dir);
      expect(status).toBe(0);
      expect(stdout).toContain("PASS: all three service images built");
      for (const { service } of SERVICES) {
        expect(stdout).toContain(`::group::${service} image build`);
        expect(stdout).toContain(`stub output for ${service}`);
      }
    });

    it("runs the three builds concurrently, not one after another", () => {
      const dir = harness(BUILD_STEP_NAME);
      const { status, trace } = runStep(dir, { SLEEP_SECS: "1" });
      expect(status).toBe(0);
      // Every build has started before any has finished. Serial execution
      // would interleave START/END per service instead.
      const events = trace.trim().split("\n");
      expect(events.slice(0, 3).every((line) => line.startsWith("START"))).toBe(true);
    });

    it.each(SERVICES)("fails the step when the $service build fails", ({ service }) => {
      const dir = harness(BUILD_STEP_NAME);
      const { status, stdout } = runStep(dir, { FAIL_SERVICES: service });
      expect(status).not.toBe(0);
      expect(stdout).toContain(`::error::${service} image build failed with exit 1`);
      expect(stdout).toContain(`::error::container image build failed for: ${service}`);
      expect(stdout).not.toContain("PASS: all three service images built");
      // The other two are still waited for and still logged.
      for (const other of SERVICES.filter((s) => s.service !== service)) {
        expect(stdout).toContain(`stub output for ${other.service}`);
      }
    });

    it("fails the step and names every service when all three builds fail", () => {
      const dir = harness(BUILD_STEP_NAME);
      const { status, stdout } = runStep(dir, {
        FAIL_SERVICES: "users reservations agent",
      });
      expect(status).not.toBe(0);
      expect(stdout).toContain(
        "::error::container image build failed for: users reservations agent"
      );
    });

    it("fails the step when a build is killed rather than exiting cleanly", () => {
      const dir = harness(BUILD_STEP_NAME);
      const { status, stdout } = runStep(dir, {
        FAIL_SERVICES: "agent",
        FAIL_STATUS: "137",
      });
      expect(status).not.toBe(0);
      expect(stdout).toContain("::error::agent image build failed with exit 137");
    });
  });

  describe("the smoke-boot steps, executed against a stub docker", () => {
    const booted = { BOOT_STATUS: "1", BOOT_OUTPUT: "Missing SENTRY_DSN in production" };

    it.each(SERVICES)("passes when $service resolves its modules and boots", ({ service }) => {
      const dir = harness(bootStepName(service));
      const { status, stdout } = runStep(dir, booted);
      expect(status).toBe(0);
      expect(stdout).toContain(`PASS: ${service} container built`);
    });

    it.each(SERVICES)("fails when $service exits 0 without the expected error", ({ service }) => {
      const dir = harness(bootStepName(service));
      const { status, stdout } = runStep(dir, {
        BOOT_STATUS: "0",
        BOOT_OUTPUT: "listening on 3000",
      });
      expect(status).not.toBe(0);
      expect(stdout).toContain(`::error::${service} container smoke-boot exited 0`);
    });

    it.each(SERVICES)("fails when $service cannot resolve a module", ({ service }) => {
      const dir = harness(bootStepName(service));
      const { status, stdout } = runStep(dir, {
        BOOT_STATUS: "1",
        BOOT_OUTPUT: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@mbe/types'",
      });
      expect(status).not.toBe(0);
      expect(stdout).toContain(`::error::${service} container smoke-boot failed module/Prisma`);
    });

    it.each(SERVICES)("fails when $service's Prisma client is missing", ({ service }) => {
      const dir = harness(bootStepName(service));
      const { status, stdout } = runStep(dir, {
        BOOT_STATUS: "1",
        BOOT_OUTPUT: "PrismaClientInitializationError: did not initialize yet",
      });
      expect(status).not.toBe(0);
      expect(stdout).toContain(`::error::${service} container smoke-boot failed module/Prisma`);
    });
  });
});
