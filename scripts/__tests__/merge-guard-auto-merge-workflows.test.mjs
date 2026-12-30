// #11658/#13628: the consolidated merge-queue workflow asks merge-guard before
// it enables auto-merge for has-pr and auto-merge-labeled PRs. Their real
// `run:` blocks are executed here with a stubbed `gh` and a `node` that
// fakes only the guard, so a refusal that does not stop the enable fails.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { load } from "js-yaml";

const ROOT = resolve(import.meta.dirname, "../..");
const SHA = "a".repeat(40);

// #11122: both paths now live in the `enqueue-auto-merge` job, so a case names
// the STEP that enables auto-merge, not the job. Keyed on the job, `find` would
// return the first of the two merge steps for both cases and silently stop
// executing the second path's real `run:` block.
const CASES = [
  {
    file: "merge-queue.yml",
    job: "enqueue-auto-merge",
    step: "Enable auto-merge for verified agent PRs",
    labels: ["has-pr", "tier:trivial"],
  },
  {
    file: "merge-queue.yml",
    job: "enqueue-auto-merge",
    step: "Check auto-merge eligibility",
    labels: ["auto-merge", "tier:trivial"],
  },
];

const workflow = (file) => load(readFileSync(join(ROOT, ".github/workflows", file), "utf8"));
const steps = (file, job) => workflow(file).jobs[job].steps;
const mergeStep = (file, job, step) => {
  const found = steps(file, job).find((s) => s.name === step);
  if (!found?.run?.includes("gh pr merge")) {
    throw new Error(`step "${step}" of ${file} ${job} no longer enables auto-merge`);
  }
  return found;
};

// Answers every `gh pr view` the two steps make; records every `pr merge`.
const GH_STUB = `#!/bin/bash
case "$*" in
  "pr merge "*) echo "$*" >> "$GH_LOG" ;;
  "pr view "*"--json labels,author,"*) echo "$PR_JSON" ;;
  "pr view "*"--json labels "*) echo "$PR_JSON" | jq -r '[.labels[].name] | join(",")' ;;
  "pr view "*"--json autoMergeRequest "*) echo false ;;
  "pr view "*"--json headRefOid "*) echo "$PR_JSON" | jq -r .headRefOid ;;
esac
`;

const NODE_STUB = `#!/bin/bash
if [ "$1" = "scripts/merge-guard.mjs" ]; then
  echo "$*" >> "$GUARD_LOG"
  exit "$GUARD_EXIT"
fi
exec "$REAL_NODE" "$@"
`;

let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function runStep(file, job, step, labels, guardExit) {
  dir = mkdtempSync(join(tmpdir(), "guard-wf-"));
  for (const [name, body] of [
    ["gh", GH_STUB],
    ["node", NODE_STUB],
  ]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  const [ghLog, guardLog] = [join(dir, "gh.log"), join(dir, "guard.log")];
  writeFileSync(ghLog, "");
  writeFileSync(guardLog, "");
  execFileSync("bash", ["-e", "-c", mergeStep(file, job, step).run], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      REAL_NODE: process.execPath,
      GH_LOG: ghLog,
      GUARD_LOG: guardLog,
      GUARD_EXIT: String(guardExit),
      EVENT_NAME: "pull_request_target",
      EVENT_PR_NUMBER: "7",
      PR_NUMBER: "7",
      PR_JSON: JSON.stringify({
        headRefOid: SHA,
        author: { login: "app/github-actions" },
        labels: labels.map((name) => ({ name })),
      }),
    },
  });
  const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean);
  return { merges: lines(ghLog), guards: lines(guardLog) };
}

describe.each(CASES)("$file $job $step merge-guard", ({ file, job, step, labels }) => {
  it("enables auto-merge only for the head the guard allowed", () => {
    const { merges, guards } = runStep(file, job, step, labels, 0);
    expect(guards).toEqual([`scripts/merge-guard.mjs check --pr 7 --sha ${SHA} --arm-auto-merge`]);
    expect(merges).toEqual([`pr merge 7 --auto --squash --match-head-commit ${SHA}`]);
  });

  it.each([1, 2])("enables nothing when the guard exits %i, without failing the job", (code) => {
    const { merges, guards } = runStep(file, job, step, labels, code);
    expect(guards).toHaveLength(1);
    expect(merges).toEqual([]);
  });

  // The guard reads the `CI Gate` check run and commit status.
  it("grants the token what the guard reads", () => {
    expect(workflow(file).permissions).toMatchObject({ checks: "read", statuses: "read" });
  });

  // It classifies unreviewed diffs from TypeScript source with nothing installed.
  it("sets up the repo's Node before the guard runs", () => {
    const all = steps(file, job);
    const setup = all.findIndex((s) => s.uses?.startsWith("actions/setup-node@"));
    expect(setup).toBeGreaterThan(-1);
    // `mergeStep` re-reads the file, so match by name rather than identity; the
    // call still throws unless that step is the one that enables auto-merge.
    expect(setup).toBeLessThan(
      all.indexOf(all.find((s) => s.name === mergeStep(file, job, step).name))
    );
    expect(all[setup].with["node-version-file"]).toBe(".nvmrc");
  });
});
