import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WORKFLOW = readFileSync(
  new URL("../../.github/workflows/post-deploy-check.yml", import.meta.url),
  "utf8"
);

/** The `run: |` script of the "Run smoke tests" step. */
function smokeScript() {
  const step = WORKFLOW.slice(WORKFLOW.indexOf("- name: Run smoke tests"));
  const block = step.match(/\n {8}run: \|\n((?: {10}.*\n|\n)+)/);
  if (!block) throw new Error('"Run smoke tests" has no run block');
  return block[1].replace(/^ {10}/gm, "");
}

/** Runs the step under `bash -e` with `npx` returning `exitCodes` in order. */
function runStep(exitCodes) {
  const dir = mkdtempSync(join(tmpdir(), "smoke-retry-"));
  const log = join(dir, "calls.log");
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub("sleep", "exit 0");
  stub(
    "npx",
    `n=$(grep -c '^npx' "${log}")\ncodes=(${exitCodes.join(" ")})\nexit "\${codes[$((n - 1))]}"`
  );
  let exitCode = 0;
  try {
    execFileSync("bash", ["-e", "-c", smokeScript()], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      stdio: "pipe",
    });
  } catch (error) {
    exitCode = error.status;
  }
  const calls = readFileSync(log, "utf8").trim().split("\n");
  rmSync(dir, { recursive: true, force: true });
  return { exitCode, calls };
}

const SUITE = "npx playwright test --config tests/smoke/playwright.config.ts";

describe("post-deploy-check.yml 'Run smoke tests' retry (#12554)", () => {
  it("runs the suite once when it passes", () => {
    expect(runStep([0])).toEqual({ exitCode: 0, calls: [SUITE] });
  });

  it("passes on a transient failure, after waiting for the deploy to settle", () => {
    expect(runStep([1, 0])).toEqual({ exitCode: 0, calls: [SUITE, "sleep 60", SUITE] });
  });

  it("still fails on a persistent failure", () => {
    expect(runStep([1, 1])).toEqual({ exitCode: 1, calls: [SUITE, "sleep 60", SUITE] });
  });
});
