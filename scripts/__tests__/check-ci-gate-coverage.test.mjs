/**
 * Regression test for #5003: `a11y-attribution` is defined in ci.yml but was
 * never added to `ci-gate`'s `needs:` list, so it can go red on an agent PR
 * and block nothing — `CI Gate` is the only required status check on main
 * (see .claude/rules/gotchas.md § CI). This asserts the invariant going
 * forward: every job in ci.yml is either in ci-gate's `needs:`, is ci-gate
 * itself, or is explicitly named in ADVISORY_JOBS with a reason.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  extractJobNames,
  extractJobNeeds,
  extractEvaluatedJobs,
  findUnreachableJobs,
  ADVISORY_JOBS,
} from "../check-ci-gate-coverage.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function makeCiYml(jobsYaml) {
  return `name: CI\n\non:\n  pull_request:\n\njobs:\n${jobsYaml}`;
}

/** Shell env-var name the real "Check required job results" step would use for `job`. */
function envVarName(job) {
  return job.toUpperCase().replace(/-/g, "_");
}

/**
 * Builds a `ci-gate` job whose `needs:` list is `needsJobs` and whose
 * "Check required job results" step only wires up `wiredJobs` (a subset of
 * `needsJobs`) via an env entry AND a `for job_result in ...` loop entry —
 * mirroring the real ci.yml step this check parses (#5050).
 */
function makeGateJob(needsJobs, wiredJobs = needsJobs) {
  const needsBlock = `    needs:\n      [\n${needsJobs.map((j) => `        ${j},\n`).join("")}      ]\n`;
  const envLines = wiredJobs
    .map((j) => `          ${envVarName(j)}: \${{ needs.${j}.result }}\n`)
    .join("");
  const forLoopVars = wiredJobs.map((j) => `"$${envVarName(j)}"`).join(" ");
  const step =
    wiredJobs.length === 0
      ? ""
      : "    steps:\n" +
        "      - name: Check required job results\n" +
        "        env:\n" +
        envLines +
        "        run: |\n" +
        `          for job_result in ${forLoopVars}; do\n` +
        '            if [ "$job_result" = "failure" ]; then exit 1; fi\n' +
        "          done\n";
  return `  ci-gate:\n${needsBlock}${step}`;
}

describe("extractJobNames", () => {
  it("returns every top-level job name in file order", () => {
    const content = makeCiYml(
      "  foo:\n    runs-on: ubuntu-latest\n  bar:\n    runs-on: ubuntu-latest\n"
    );

    expect(extractJobNames(content)).toEqual(["foo", "bar"]);
  });
});

describe("extractJobNeeds", () => {
  it("parses a bracketed multi-line needs list", () => {
    const content = makeCiYml(
      "  gate:\n    needs:\n      [\n        foo,\n        bar,\n      ]\n"
    );

    expect(extractJobNeeds(content, "gate")).toEqual(["foo", "bar"]);
  });

  it("parses a block-list needs form", () => {
    const content = makeCiYml("  gate:\n    needs:\n      - foo\n      - bar\n");

    expect(extractJobNeeds(content, "gate")).toEqual(["foo", "bar"]);
  });

  it("parses a single inline-scalar needs value", () => {
    const content = makeCiYml("  gate:\n    needs: foo\n");

    expect(extractJobNeeds(content, "gate")).toEqual(["foo"]);
  });

  it("returns [] for a job with no needs", () => {
    const content = makeCiYml("  gate:\n    runs-on: ubuntu-latest\n");

    expect(extractJobNeeds(content, "gate")).toEqual([]);
  });
});

describe("findUnreachableJobs", () => {
  it("RED case: flags a job that is defined but not in ci-gate's needs", () => {
    const content = makeCiYml(
      [
        "  foo:\n    runs-on: ubuntu-latest\n",
        "  bar:\n    runs-on: ubuntu-latest\n",
        makeGateJob(["foo"]),
      ].join("")
    );

    expect(findUnreachableJobs(content, {})).toEqual(["bar"]);
  });

  it("does not flag a job that is in ci-gate's needs and is evaluated by its result loop", () => {
    const content = makeCiYml(
      ["  foo:\n    runs-on: ubuntu-latest\n", makeGateJob(["foo"])].join("")
    );

    expect(findUnreachableJobs(content, {})).toEqual([]);
  });

  it("does not flag a job explicitly named in the advisory allowlist", () => {
    const content = makeCiYml(
      [
        "  foo:\n    runs-on: ubuntu-latest\n",
        "  advisory-job:\n    runs-on: ubuntu-latest\n",
        makeGateJob(["foo"]),
      ].join("")
    );

    expect(
      findUnreachableJobs(content, { "advisory-job": "informational only, never gates a PR" })
    ).toEqual([]);
  });

  it("does not flag ci-gate itself", () => {
    const content = makeCiYml("  ci-gate:\n    needs:\n      [\n      ]\n");

    expect(findUnreachableJobs(content, {})).toEqual([]);
  });

  it(
    "RED case (#5050): flags a job in ci-gate's needs whose result is never read by the " +
      "'Check required job results' env block / for-loop — being in `needs:` alone is not enough " +
      "because ci-gate runs with `if: always()`",
    () => {
      const content = makeCiYml(
        [
          "  detect-changes:\n    runs-on: ubuntu-latest\n",
          "  foo-job:\n    runs-on: ubuntu-latest\n",
          makeGateJob(["detect-changes", "foo-job"], ["detect-changes"]),
        ].join("")
      );

      expect(findUnreachableJobs(content, {})).toEqual(["foo-job"]);
    }
  );
});

describe("extractEvaluatedJobs", () => {
  it("returns only jobs with both an env entry and a for-loop read", () => {
    const content = makeCiYml(
      [
        "  detect-changes:\n    runs-on: ubuntu-latest\n",
        "  foo-job:\n    runs-on: ubuntu-latest\n",
        makeGateJob(["detect-changes", "foo-job"], ["detect-changes"]),
      ].join("")
    );

    expect(extractEvaluatedJobs(content)).toEqual(["detect-changes"]);
  });
});

/**
 * Builds a `ci-gate` job whose result-check step hands the whole `needs`
 * context to scripts/ci-gate-required-results.mjs — the fail-closed form
 * that replaced the inline env/for-loop (PR #6077 incident, 2026-10-05).
 */
function makeModuleGateJob(needsJobs, { invokeModule = true } = {}) {
  const needsBlock = `    needs:\n      [\n${needsJobs.map((j) => `        ${j},\n`).join("")}      ]\n`;
  return (
    `  ci-gate:\n${needsBlock}` +
    "    steps:\n" +
    "      - name: Check required job results\n" +
    "        env:\n" +
    "          NEEDS_JSON: ${{ toJSON(needs) }}\n" +
    "        run: |\n" +
    "          set -euo pipefail\n" +
    (invokeModule ? "          node scripts/ci-gate-required-results.mjs\n" : "          true\n")
  );
}

describe("extractEvaluatedJobs — toJSON(needs) module form", () => {
  it("treats every needs job as evaluated when the step passes toJSON(needs) to the module", () => {
    const content = makeCiYml(
      [
        "  detect-changes:\n    runs-on: ubuntu-latest\n",
        "  foo-job:\n    runs-on: ubuntu-latest\n",
        makeModuleGateJob(["detect-changes", "foo-job"]),
      ].join("")
    );

    expect(extractEvaluatedJobs(content)).toEqual(["detect-changes", "foo-job"]);
    expect(findUnreachableJobs(content, {})).toEqual([]);
  });

  it("evaluates nothing when toJSON(needs) is exposed but the module is never invoked", () => {
    const content = makeCiYml(
      [
        "  foo-job:\n    runs-on: ubuntu-latest\n",
        makeModuleGateJob(["foo-job"], { invokeModule: false }),
      ].join("")
    );

    expect(extractEvaluatedJobs(content)).toEqual([]);
    expect(findUnreachableJobs(content, {})).toEqual(["foo-job"]);
  });
});

describe("the real repository ci.yml", () => {
  it("has zero jobs unreachable from ci-gate's needs (RED before #5003's fix)", () => {
    const content = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf-8");

    expect(findUnreachableJobs(content)).toEqual([]);
  });

  it("a11y-attribution is in ci-gate's needs list", () => {
    const content = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf-8");

    expect(extractJobNeeds(content, "ci-gate")).toContain("a11y-attribution");
  });

  it("report-health and e2e-dispatch are the only advisory jobs, each with a reason", () => {
    expect(Object.keys(ADVISORY_JOBS)).toEqual(["report-health", "e2e-dispatch"]);
    expect(ADVISORY_JOBS["report-health"]).toBeTruthy();
    expect(ADVISORY_JOBS["e2e-dispatch"]).toBeTruthy();
  });
});

// #5465 moved the check list out of package.json's `&&` chain into
// REPO_AUDIT_CHECKS — the audit's source of truth is now that array.
describe("repo-audit wiring", () => {
  it("repo-audit runs this check, so a regression fails CI instead of sitting unnoticed", () => {
    expect(REPO_AUDIT_CHECKS.flatMap((check) => check.args)).toContain(
      "scripts/check-ci-gate-coverage.mjs"
    );
  });
});

describe("flow-style needs (#6393)", () => {
  it("reads a single-line flow list and a scalar needs", () => {
    const yml = makeCiYml(
      "  a:\n    runs-on: x\n  b:\n    needs: a\n  ci-gate:\n    needs: [a, b]\n"
    );
    expect(extractJobNeeds(yml, "ci-gate")).toEqual(["a", "b"]);
    expect(extractJobNeeds(yml, "b")).toEqual(["a"]);
  });
});
