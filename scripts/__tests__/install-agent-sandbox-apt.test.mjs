import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { load as loadYaml } from "js-yaml";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACTION_DIR = resolve(REPO_ROOT, ".github", "actions", "install-agent-sandbox");
const ACTION_PATH = resolve(ACTION_DIR, "action.yml");
const INSTALL_SCRIPT_PATH = resolve(ACTION_DIR, "install.sh");
const CI_WORKFLOW_PATH = resolve(REPO_ROOT, ".github", "workflows", "ci.yml");

/** Strip comment lines, so a comment naming a command never reads as the command. */
function shellCode(text) {
  return text
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

/**
 * `Install agent sandbox dependencies` runs on every `rest` leg of `ci.yml`,
 * i.e. on essentially every PR and every push to main. Measured on job
 * 153052310965 the step took 19.9 s, of which `apt-get update -qq` was 11.9 s
 * — spent refreshing every apt index so that one small package (`socat`) could
 * be unpacked; `bubblewrap` was already on the runner image and was never
 * unpacked at all.
 *
 * The runner images ship populated apt indices, so the refresh is only needed
 * when the cached index no longer resolves a package. Try the install first and
 * fall back to `update` + install, rather than paying the refresh every run.
 *
 * That left the install itself, which is not avoidable: `socat` genuinely is
 * absent from the image, so the step still reads 25.5 s on job 154772451581
 * (14.6 s of apt resolve and download, 8.2 s of dpkg's status-database read).
 * None of that work needs the workspace, so `ci.yml` starts it before
 * `setup-workspace` and collects it after the cache restores, where ~43 s of
 * steps that do not need the sandbox hide it.
 *
 * The protection this step exists for must not weaken: both tools still have to
 * be installed, and the step must fail loudly when either is missing, instead
 * of letting agent-core's integration test reach a session with no sandbox.
 */
describe("install-agent-sandbox apt cost", () => {
  const action = loadYaml(readFileSync(ACTION_PATH, "utf8"));
  const steps = action.runs.steps;
  const startStep = steps.find((step) => String(step.if ?? "").includes("'start'"));
  const finishStep = steps.find((step) => String(step.if ?? "").includes("'finish'"));
  const installScript = readFileSync(INSTALL_SCRIPT_PATH, "utf8");
  const installCode = shellCode(installScript);

  const firstAptGet = installCode.search(/apt-get\s+(update|install)/);
  const firstUpdate = installCode.search(/apt-get\s+update/);
  const firstInstall = installCode.search(/apt-get\s+install/);

  it("does not refresh the apt index before it has tried the install", () => {
    expect(firstInstall).toBeGreaterThanOrEqual(0);
    expect(firstAptGet).toBe(firstInstall);
  });

  it("keeps an apt-get update fallback, so a stale index still resolves", () => {
    expect(firstUpdate).toBeGreaterThan(firstInstall);
    // The fallback re-runs the install after refreshing, rather than leaving
    // the packages unresolved.
    expect(installCode.slice(firstUpdate).search(/apt-get\s+install/)).toBeGreaterThan(-1);
  });

  it("still installs both tools the SDK sandbox needs", () => {
    for (const pkg of ["bubblewrap", "socat"]) {
      expect(installCode).toContain(pkg);
    }
  });

  it("skips the install entirely when both binaries are already present", () => {
    expect(installCode).toMatch(/command -v bwrap[\s\S]*command -v socat/);
  });

  it("offers both phases, and stays synchronous for a caller that names neither", () => {
    expect(action.inputs.phase.default).toBe("finish");
    expect(startStep).toBeDefined();
    expect(finishStep).toBeDefined();
  });

  describe("the start phase", () => {
    const code = shellCode(startStep.run);

    it("runs the shared install script in the background", () => {
      // One script, shared by both phases: the background install and the
      // synchronous fallback cannot drift apart.
      expect(code).toMatch(/install\.sh/);
      expect(code).toMatch(/&\s*$/m);
      // The runner waits on a step's own file descriptors, so an unredirected
      // background child hangs the job.
      expect(code).toMatch(/>\s*"\$log"\s+2>&1/);
    });

    it("records the pid so the finish phase can collect it", () => {
      expect(code).toMatch(/pid=\$!/);
      expect(code).toMatch(/echo "\$pid" >"\$pidfile"/);
    });

    it("never asserts the binaries itself, which would make it block", () => {
      expect(code).not.toMatch(/^\s*command -v bwrap\s*$/m);
      expect(code).not.toMatch(/^\s*command -v socat\s*$/m);
    });
  });

  describe("the finish phase", () => {
    const code = shellCode(finishStep.run);

    it("waits for a started install before it asserts anything", () => {
      const wait = code.search(/kill -0/);
      expect(wait).toBeGreaterThanOrEqual(0);
      expect(code.search(/command -v bwrap/)).toBeGreaterThan(wait);
    });

    it("installs synchronously when no start phase ran", () => {
      // nightly-compliance.yml and acmm-cold-start.yml call the action once,
      // with no `phase`, and must still get the whole install.
      expect(code).toMatch(/else[\s\S]*install\.sh/);
    });

    it("fails the step when either binary is missing afterwards", () => {
      // `shell: bash` runs with `-e`, so a bare `command -v` assertion is enough.
      for (const bin of ["bwrap", "socat"]) {
        expect(code).toMatch(new RegExp(`command -v ${bin}[^\\n]*\\n(?![^\\n]*\\|\\|)`));
      }
      expect(finishStep["continue-on-error"]).toBeUndefined();
    });

    it("still relaxes the two apparmor restrictions the sandbox needs", () => {
      expect(finishStep.run).toContain("kernel.apparmor_restrict_unprivileged_userns=0");
      expect(finishStep.run).toContain("/etc/apparmor.d/bwrap-userns-restrict");
      expect(finishStep.run).toContain("apparmor_parser -R");
    });
  });

  describe("ci.yml overlaps the install with the workspace setup", () => {
    const workflow = loadYaml(readFileSync(CI_WORKFLOW_PATH, "utf8"));
    const testSteps = workflow.jobs.test.steps;
    const indexOf = (predicate) => testSteps.findIndex(predicate);

    const start = indexOf((step) => step.with?.phase === "start");
    const setup = indexOf((step) => step.uses === "./.github/actions/setup-workspace");
    const finish = indexOf((step) => step.with?.phase === "finish");
    const tests = indexOf((step) => step.name === "Run tests with coverage");

    it("starts the install before the workspace setup", () => {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(setup).toBeGreaterThan(start);
    });

    it("collects it after the setup and before the tests that need it", () => {
      expect(finish).toBeGreaterThan(setup);
      expect(tests).toBeGreaterThan(finish);
    });

    it("gates both phases on the leg that runs agent-core's integration test", () => {
      for (const index of [start, finish]) {
        expect(testSteps[index].if).toBe("matrix.leg == 'rest'");
        expect(testSteps[index].uses).toBe("./.github/actions/install-agent-sandbox");
      }
    });
  });
});
