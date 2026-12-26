import { execFileSync, execFileSync as run } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SCRIPT = join(REPO_ROOT, "scripts/ci/build-service-images.sh");

/** The three service images `Container Checks` builds and smoke-boots (#13104). */
const SERVICES = ["users", "reservations", "agent"];

/**
 * `Container Checks` built the three service images in three consecutive
 * steps, so their durations added up: measured 93 + 104 + 190 = 387s of a 470s
 * job (run 51719418450, job 159882907429, and two siblings within 8s of it).
 * That made the job the repo's wall-clock tail — every `ci.yml` PR run over
 * 11.3 min in the 29 newest runs ran `Container Checks`, median 10.6 min
 * against 7.2 min without it — and it sat on the critical path to `CI Gate`
 * 53% of the time.
 *
 * GitHub Actions steps cannot overlap, so the three builds now run as
 * background jobs of ONE step, through `scripts/ci/build-service-images.sh`.
 * One BuildKit instance also dedupes the stages the three Dockerfiles share.
 *
 * The hazard a `&`/`wait` rewrite introduces is a SWALLOWED FAILURE: a
 * backgrounded `docker buildx build` that exits non-zero while the step still
 * exits 0 would turn a real DigitalOcean-build regression into a green
 * `CI Gate`. Every assertion below exists to keep that impossible: the script
 * must collect each background build's own exit status and fail on any of
 * them, and it must still build all three images under their own cache scopes.
 * The `docker` stub here is a BARRIER, not a timer, so a reviewer who
 * re-serialises the builds fails this suite deterministically rather than
 * flakily.
 */
describe("ci.yml Container Checks builds the service images in parallel", () => {
  const containers = getJob(CI, "containers");

  it("has one step that builds every service image through the parallel builder", () => {
    const builders = containers.steps.filter((s) =>
      (s.run ?? "").includes("scripts/ci/build-service-images.sh")
    );
    expect(builders).toHaveLength(1);
    for (const service of SERVICES) {
      expect(builders[0].run).toContain(`${service}:services/${service}/Dockerfile`);
    }
  });

  it("no longer serialises the builds across separate steps", () => {
    const serialBuilds = containers.steps.filter((s) =>
      (s.run ?? "").includes("docker buildx build")
    );
    expect(serialBuilds.map((s) => s.name)).toEqual([]);
  });

  it.each(SERVICES)("still smoke-boots the %s image with every assertion intact", (service) => {
    const step = containers.steps.find(
      (s) =>
        (s.run ?? "").includes(`docker run --rm`) &&
        (s.run ?? "").includes(`mbe-${service}-smoke:ci`)
    );
    expect(step, `no smoke-boot step for ${service}`).toBeDefined();
    // The boot must still fail closed on a timeout, on broken ESM/Prisma
    // resolution, and on anything but the expected production-config abort.
    expect(step.run).toContain("timeout 20 docker run --rm");
    expect(step.run).toContain("ERR_MODULE_NOT_FOUND");
    expect(step.run).toContain("PrismaClientInitializationError");
    expect(step.run).toContain("Missing SENTRY_DSN in production");
    expect(step.run).toContain('[ "$STATUS" -eq 124 ]');
  });
});

describe("build-service-images.sh", () => {
  const dirs = [];

  function sandbox() {
    const dir = mkdtempSync(join(tmpdir(), "mbe-parallel-build-"));
    dirs.push(dir);
    return dir;
  }

  /**
   * Writes a stubbed `docker` that blocks until `count` invocations have
   * started. Serial builds never reach the barrier, so they exit 9 and the
   * script must report a failure.
   */
  function stubDocker(dir, { count = 3, failService = "", ref = "refs/heads/main" } = {}) {
    const bin = join(dir, "bin");
    run("mkdir", ["-p", bin]);
    const stub = join(bin, "docker");
    writeFileSync(
      stub,
      [
        "#!/usr/bin/env bash",
        'printf "%s\\n" "$*" > "$ARGS_DIR/args-$$.txt"',
        'if [ -n "$FAIL_SERVICE" ] && printf "%s" "$*" | grep -q "mbe-$FAIL_SERVICE-smoke:ci"; then',
        '  echo "boom: $FAIL_SERVICE" >&2',
        "  exit 1",
        "fi",
        'touch "$ARGS_DIR/started-$$"',
        "for _ in $(seq 1 100); do",
        '  n=$(find "$ARGS_DIR" -name "started-*" | wc -l)',
        '  if [ "$n" -ge "$BARRIER_COUNT" ]; then exit 0; fi',
        "  sleep 0.1",
        "done",
        "exit 9",
        "",
      ].join("\n")
    );
    chmodSync(stub, 0o755);
    const argsDir = join(dir, "args");
    run("mkdir", ["-p", argsDir]);
    return {
      bin,
      argsDir,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        ARGS_DIR: argsDir,
        BARRIER_COUNT: String(count),
        FAIL_SERVICE: failService,
        RUNNER_TEMP: join(dir, "runner-temp"),
        // Explicit, never inherited: a real runner exports GITHUB_REF, so a
        // test that let it through would assert one thing locally
        // (`refs/heads/main` absent) and another in CI (`refs/pull/N/merge`).
        GITHUB_REF: ref,
      },
    };
  }

  function invoke(env, args, cwd) {
    try {
      const stdout = execFileSync("bash", [SCRIPT, ...args], {
        env,
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, stdout };
    } catch (err) {
      return { code: err.status ?? 1, stdout: `${err.stdout ?? ""}${err.stderr ?? ""}` };
    }
  }

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  const specs = SERVICES.map((s) => `${s}:services/${s}/Dockerfile`);

  it("starts every build before any of them finishes", () => {
    const dir = sandbox();
    const { env } = stubDocker(dir, { count: SERVICES.length });
    const { code, stdout } = invoke(env, specs, dir);
    expect(stdout).not.toContain("exit 9");
    expect(code).toBe(0);
  });

  it("builds each image under its own tag and GHA cache scope", () => {
    const dir = sandbox();
    const { env, argsDir } = stubDocker(dir, { count: SERVICES.length });
    expect(invoke(env, specs, dir).code).toBe(0);
    const calls = run("bash", ["-c", `cat ${argsDir}/args-*.txt`], { encoding: "utf8" });
    // `--load` is what puts the image in the daemon for the smoke-boot steps to
    // `docker run`; without it every smoke-boot fails on a missing image.
    expect(calls.match(/--load/g) ?? []).toHaveLength(SERVICES.length);
    for (const service of SERVICES) {
      expect(calls).toContain(`-t mbe-${service}-smoke:ci`);
      expect(calls).toContain(`-f services/${service}/Dockerfile`);
      expect(calls).toContain(`--cache-from type=gha,scope=${service}`);
    }
  });

  /**
   * `--cache-to type=gha` on a `pull_request` run writes a cache NO OTHER ref
   * can read: GitHub scopes an Actions cache to the ref that wrote it, and a
   * PR writes `refs/pull/N/merge`. Measured cost of that write, from the
   * `exporting to GitHub Actions Cache` phase of the three concurrent builds
   * on four cache-miss PR runs: 40.2s, 50.1s, 142.5s and 148.6s for the
   * slowest of the three (jobs 160483902113, 160455964918, 160471487871,
   * 160482237727). It is also written from the repo's shared 10 GB cache
   * budget, and job 160482237727 shows that budget's blobs already going
   * missing under the imported manifest -- `#14 [builder 5/8] RUN pnpm
   * install ... ERROR: blob sha256:fd446cf...: not found` -- which is what
   * turns a cache hit into a 491s rebuild.
   *
   * So the cache is PUBLISHED from `refs/heads/main` only, and READ
   * everywhere. The read is the half that makes PR builds fast, so it must
   * never be dropped; a PR that pushes twice loses only its own first push's
   * layers and still reads main's.
   */
  it("publishes the build cache from main, so a PR run does not pay for a write no ref can read", () => {
    const dir = sandbox();
    const { env, argsDir } = stubDocker(dir, { count: SERVICES.length, ref: "refs/heads/main" });
    expect(invoke(env, specs, dir).code).toBe(0);
    const calls = run("bash", ["-c", `cat ${argsDir}/args-*.txt`], { encoding: "utf8" });
    for (const service of SERVICES) {
      expect(calls).toContain(`--cache-to type=gha,mode=max,scope=${service},ignore-error=true`);
    }
  });

  it.each(["refs/pull/4242/merge", "refs/heads/fix/some-branch", ""])(
    "writes no build cache on %s, but still reads main's",
    (ref) => {
      const dir = sandbox();
      const { env, argsDir } = stubDocker(dir, { count: SERVICES.length, ref });
      expect(invoke(env, specs, dir).code).toBe(0);
      const calls = run("bash", ["-c", `cat ${argsDir}/args-*.txt`], { encoding: "utf8" });
      expect(calls).not.toContain("--cache-to");
      // Dropping the read instead of the write would make every PR build cold.
      for (const service of SERVICES) {
        expect(calls).toContain(`--cache-from type=gha,scope=${service}`);
      }
    }
  );

  // Every position, not just the last. A mutant that keeps only the LAST
  // `wait` status still fails when `agent` fails, so a single failing case
  // cannot tell a correct implementation from that one.
  it.each(SERVICES)("fails the step when the %s build fails, naming it", (failService) => {
    const dir = sandbox();
    // The others reach the barrier; this one exits 1 without touching it.
    const { env } = stubDocker(dir, { count: SERVICES.length - 1, failService });
    const { code, stdout } = invoke(env, specs, dir);
    expect(code).not.toBe(0);
    // The error line, not a bare name: every log-group header prints each name,
    // so `toContain(failService)` alone would pass even on a swallowed failure.
    expect(stdout).toContain(`service image build failed: ${failService}`);
  });

  it("prints every build's log, including a successful build's", () => {
    const dir = sandbox();
    const { env } = stubDocker(dir, { count: SERVICES.length - 1, failService: "agent" });
    const { stdout } = invoke(env, specs, dir);
    expect(stdout).toContain("boom: agent");
    for (const service of SERVICES) {
      expect(stdout).toContain(`build-service-images: ${service}`);
    }
  });

  it("refuses to run with no service specs, rather than passing vacuously", () => {
    const dir = sandbox();
    const { env } = stubDocker(dir, { count: 1 });
    expect(invoke(env, [], dir).code).not.toBe(0);
  });
});
