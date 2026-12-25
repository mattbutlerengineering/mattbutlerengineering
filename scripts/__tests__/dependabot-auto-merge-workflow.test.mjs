/**
 * Pins the security invariants and policy wiring of dependabot-auto-merge.yml
 * (#6650) by reading the real workflow. The workflow runs on
 * `pull_request_target` with a write token, so the guards matter more than the
 * features: Dependabot-only actor, no PR-head checkout, no `${{ }}`
 * interpolation of PR-derived values into a script body.
 */

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WORKFLOW = "dependabot-auto-merge.yml";
const job = () => getJob(loadWorkflow(WORKFLOW), "auto-merge");

describe("dependabot-auto-merge.yml", () => {
  it("keeps pull_request_target and the dependabot actor gate", () => {
    const wf = loadWorkflow(WORKFLOW);
    expect(Object.keys(wf.on)).toEqual(["pull_request_target"]);
    expect(job().if).toBe("github.actor == 'dependabot[bot]'");
  });

  it("never checks out PR head code (no ref/repository on checkout)", () => {
    const checkouts = job().steps.filter((s) => (s.uses ?? "").startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0].with ?? {}).not.toHaveProperty("ref");
    expect(checkouts[0].with ?? {}).not.toHaveProperty("repository");
    expect(checkouts[0].with?.["persist-credentials"]).toBe(false);
  });

  it("decides via the policy CLI with pipefail, metadata passed through env", () => {
    const step = getStep(job(), "Decide");
    expect(step.run).toContain("set -o pipefail");
    expect(step.run).toContain("scripts/dependabot-auto-merge-policy.mjs decide");
    expect(step.run).not.toContain("${{");
    expect(Object.keys(step.env).sort()).toEqual([
      "DEPENDENCY_NAMES",
      "ECOSYSTEM",
      "GROUP",
      "UPDATE_TYPE",
    ]);
  });

  it("merges only on a merge decision and comments the policy reason otherwise", () => {
    const mergeStep = getStep(job(), "Auto-merge");
    expect(mergeStep.if).toBe("steps.decide.outputs.action == 'merge'");
    expect(mergeStep.run).toContain("gh pr merge --auto --squash");

    const commentStep = getStep(job(), /manual review/);
    expect(commentStep.if).toBe("steps.decide.outputs.action == 'manual'");
    expect(commentStep.env.REASON).toBe("${{ steps.decide.outputs.reason }}");
    expect(commentStep.run).not.toContain("${{");
    expect(commentStep.run).not.toMatch(/production dependency/);
  });

  // #13857: `--auto` merges on green checks alone, so a held PR must not be armed.
  // The merge queue disarms on label; this stops a later push from re-arming.
  it.each([
    ["needs-review\ndependencies", 0, []],
    ["dependencies", 0, ["pr merge --auto --squash URL"]],
    ["", 1, []],
  ])(
    "arms auto-merge only when live labels %j allow it (gh view exit %i)",
    (labels, viewExit, expected) => {
      const dir = mkdtempSync(join(tmpdir(), "dependabot-hold-"));
      try {
        const log = join(dir, "merge.log");
        writeFileSync(log, "");
        writeFileSync(
          join(dir, "gh"),
          `#!/bin/bash
if [ "$2" = "view" ]; then printf '%s\\n' "$LABELS"; exit "$VIEW_EXIT"; fi
echo "$*" >> "$GH_LOG"
`
        );
        chmodSync(join(dir, "gh"), 0o755);
        const run = () =>
          execFileSync("bash", ["-e", "-c", getStep(job(), "Auto-merge").run], {
            stdio: "pipe",
            env: {
              PATH: `${dir}:${process.env.PATH}`,
              GH_LOG: log,
              LABELS: labels,
              VIEW_EXIT: String(viewExit),
              PR_URL: "URL",
            },
          });
        if (viewExit === 0) run();
        else expect(run).toThrow();
        expect(readFileSync(log, "utf8").split("\n").filter(Boolean)).toEqual(expected);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it("no run: block interpolates expressions directly", () => {
    for (const step of job().steps.filter((s) => s.run)) {
      expect(step.run).not.toContain("${{");
    }
  });
});

describe("dependabot.yml grouping (#6650)", () => {
  const text = readFileSync(resolve(ROOT, ".github/dependabot.yml"), "utf8");

  it("declares official-actions for actions/* and github/*", () => {
    expect(text).toMatch(/official-actions:\s*\n\s*patterns: \["actions\/\*", "github\/\*"\]/);
  });

  it("declares a types group with no dependency-type restriction", () => {
    expect(text).toMatch(/\n {6}types:\n {8}patterns: \["@types\/\*"\]\n(?! {8}dependency-type)/);
  });

  it("playwright and @playwright/* bump together in dev-deps, not production-deps", () => {
    const devDeps = text.match(/dev-deps:\n(?: {8}.*\n)+/)[0];
    expect(devDeps).toContain('"playwright*"');
    expect(devDeps).toContain('"@playwright/*"');
    const exclude = text.match(/exclude-patterns:\n([\s\S]*?\])/)[1];
    expect(exclude).toContain('"@playwright/*"');
  });

  it("dev-deps no longer lists @types/*", () => {
    const devDeps = text.match(/dev-deps:\n(?: {8}.*\n)+/)[0];
    expect(devDeps).not.toContain("@types/*");
  });
});
