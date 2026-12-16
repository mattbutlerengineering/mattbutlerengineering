import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { load as loadYaml } from "js-yaml";

const ACTION_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".github",
  "actions",
  "install-agent-sandbox",
  "action.yml"
);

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
 * The protection this step exists for must not weaken: both tools still have to
 * be installed, and the step must fail loudly when either is missing, instead
 * of letting agent-core's integration test reach a session with no sandbox.
 */
describe("install-agent-sandbox apt cost", () => {
  const action = loadYaml(readFileSync(ACTION_PATH, "utf8"));
  const step = action.runs.steps.find((s) => typeof s.run === "string");
  const run = step.run;
  // Assert on what the shell executes: a comment naming `apt-get update`
  // must not read as a refresh.
  const code = run
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

  const firstAptGet = code.search(/apt-get\s+(update|install)/);
  const firstUpdate = code.search(/apt-get\s+update/);
  const firstInstall = code.search(/apt-get\s+install/);

  it("does not refresh the apt index before it has tried the install", () => {
    expect(firstInstall).toBeGreaterThanOrEqual(0);
    expect(firstAptGet).toBe(firstInstall);
  });

  it("keeps an apt-get update fallback, so a stale index still resolves", () => {
    expect(firstUpdate).toBeGreaterThan(firstInstall);
    // The fallback re-runs the install after refreshing, rather than leaving
    // the packages unresolved.
    expect(code.slice(firstUpdate).search(/apt-get\s+install/)).toBeGreaterThan(-1);
  });

  it("still installs both tools the SDK sandbox needs", () => {
    for (const pkg of ["bubblewrap", "socat"]) {
      expect(code).toContain(pkg);
    }
  });

  it("fails the step when either binary is missing afterwards", () => {
    // `shell: bash` runs with `-e`, so a bare `command -v` assertion is enough.
    for (const bin of ["bwrap", "socat"]) {
      expect(code).toMatch(new RegExp(`command -v ${bin}[^\\n]*\\n(?![^\\n]*\\|\\|)`));
    }
    expect(step["continue-on-error"]).toBeUndefined();
  });

  it("still relaxes the two apparmor restrictions the sandbox needs", () => {
    expect(run).toContain("kernel.apparmor_restrict_unprivileged_userns=0");
    expect(run).toContain("/etc/apparmor.d/bwrap-userns-restrict");
    expect(run).toContain("apparmor_parser -R");
  });
});
