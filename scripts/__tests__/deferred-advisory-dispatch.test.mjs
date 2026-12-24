import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const DISPATCHER = loadWorkflow("e2e-after-ci.yml");
const dispatchJob = getJob(DISPATCHER, "dispatch");
const step = getStep(dispatchJob, "Dispatch deferred advisory workflows on the PR branch");

const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$GH_LOG"
exit 0
`;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runDispatch(changedPaths, { compareComplete = "1" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "deferred-advisory-"));
  dirs.push(dir);
  const gh = join(dir, "gh");
  writeFileSync(gh, FAKE_GH);
  chmodSync(gh, 0o755);
  const log = join(dir, "gh.log");
  writeFileSync(log, "");
  const changedFile = join(dir, "changed.txt");
  writeFileSync(changedFile, changedPaths.join("\n") + (changedPaths.length ? "\n" : ""));
  execFileSync("bash", ["-e", "-c", step.run], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_LOG: log,
      REPO: "owner/repo",
      HEAD_BRANCH: "feat/test",
      HEAD_SHA: "abc123",
      PR_NUMBER: "42",
      COMPARE_COMPLETE: compareComplete,
      CHANGED_FILE: changedFile,
    },
    stdio: "pipe",
  });
  return readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.match(/^workflow run (\S+)/)?.[1])
    .filter(Boolean)
    .sort();
}

describe("e2e-after-ci.yml dispatches deferred advisory PR workflows (#13169)", () => {
  it("gates the step on !cancelled() and eligible == 'true'", () => {
    expect(step.if).toContain("!cancelled()");
    expect(step.if).toContain("steps.e2e.outputs.eligible == 'true'");
  });

  it("skips all three advisory workflows on docs-only PRs", () => {
    expect(runDispatch(["README.md", "docs/notes.md"])).toEqual([]);
  });

  it("skips all three on hospitality test diffs alone", () => {
    expect(
      runDispatch([
        "apps/hospitality/src/App.test.tsx",
        "apps/hospitality/src/utils/seating.test.ts",
      ])
    ).toEqual([]);
  });

  it("skips apps-visual on hospitality markdown diffs while matching preview-deploy's un-negated apps/**", () => {
    expect(runDispatch(["apps/hospitality/README.md"])).toEqual(["preview-deploy.yml"]);
  });

  it("still dispatches apps-visual for hospitality e2e files", () => {
    expect(runDispatch(["apps/hospitality/e2e/visual.spec.ts"])).toEqual(["apps-visual.yml"]);
  });

  it("dispatches preview-deploy and apps-visual for hospitality app source changes", () => {
    expect(runDispatch(["apps/hospitality/src/App.tsx"])).toEqual([
      "apps-visual.yml",
      "preview-deploy.yml",
    ]);
  });

  it("dispatches all three for packages/rialto source changes", () => {
    expect(runDispatch(["packages/rialto/src/components/Button/Button.tsx"])).toEqual([
      "apps-visual.yml",
      "preview-deploy.yml",
      "storybook.yml",
    ]);
  });

  it("dispatches only storybook for docs/assembly-line changes", () => {
    expect(runDispatch(["docs/assembly-line/index.html"])).toEqual(["storybook.yml"]);
  });

  it("fails open and dispatches all three when compare is incomplete", () => {
    expect(runDispatch(["README.md"], { compareComplete: "0" })).toEqual([
      "apps-visual.yml",
      "preview-deploy.yml",
      "storybook.yml",
    ]);
  });
});
