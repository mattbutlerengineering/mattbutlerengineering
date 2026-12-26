// #11688/#13628: the consolidated merge-queue workflow's auto-merge enqueuer
// refuses to arm while `CI Gate` is pending, so it must evaluate the PR again
// once CI completes. Two paths: `workflow_run` for CI runs GitHub reports, and
// a dispatch from ci.yml for CI runs dispatched by GITHUB_TOKEN, which fire no
// `workflow_run`. The real `run:` blocks are executed here with a stubbed `gh`.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { load } from "js-yaml";

const ROOT = resolve(import.meta.dirname, "../..");
const SHA = "a".repeat(40);

const workflow = (file) => load(readFileSync(join(ROOT, ".github/workflows", file), "utf8"));
const mergeQueue = workflow("merge-queue.yml");
const ci = workflow("ci.yml");
const evaluate = mergeQueue.jobs["enqueue-auto-merge"];
const resolveStep = evaluate.steps.find((s) => s.id === "pr");
// #11122: the has-pr path shares this job, so the auto-merge path's own gate
// is the `pr` step's `if:`; the job `if:` is the union of both.
const condition = String(resolveStep.if).replace(/\s+/g, " ");

const GH_STUB = `#!/bin/bash
echo "$*" >> "$GH_LOG"
case "$*" in
  "pr list "*) echo "$PR_LIST" | jq -r "\${@: -1}" ;;
  "api "*) echo "$LABELS" ;;
esac
`;

let dir;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

function run(script, env) {
  dir = mkdtempSync(join(tmpdir(), "auto-merge-ci-"));
  writeFileSync(join(dir, "gh"), GH_STUB);
  chmodSync(join(dir, "gh"), 0o755);
  const [ghLog, output] = [join(dir, "gh.log"), join(dir, "output")];
  writeFileSync(ghLog, "");
  writeFileSync(output, "");
  execFileSync("bash", ["-e", "-c", script], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: `${dir}:${process.env.PATH}`, GH_LOG: ghLog, GITHUB_OUTPUT: output, ...env },
  });
  const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean);
  return { calls: lines(ghLog), outputs: lines(output) };
}

const PR_LIST = JSON.stringify([
  { number: 3, headRefOid: "b".repeat(40) },
  { number: 7, headRefOid: SHA },
]);

describe("merge-queue auto-merge enqueuer re-evaluates when CI completes", () => {
  it("is triggered by the completion of the CI workflow", () => {
    expect(mergeQueue.on.workflow_run.workflows).toEqual(expect.arrayContaining([ci.name]));
    expect(mergeQueue.on.workflow_run.types).toEqual(["completed"]);
  });

  it("runs the job only for a successful CI run that is not a push", () => {
    expect(condition).toContain("github.event_name == 'workflow_run'");
    expect(condition).toContain("github.event.workflow_run.name == 'CI'");
    expect(condition).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(condition).toContain("github.event.workflow_run.event != 'push'");
  });

  it("resolves the open PR whose head is the SHA CI ran on", () => {
    expect(resolveStep.env.HEAD_SHA).toContain("github.event.workflow_run.head_sha");
    const { outputs } = run(resolveStep.run, {
      EVENT_NAME: "workflow_run",
      HEAD_SHA: SHA,
      PR_LIST,
    });
    expect(outputs).toEqual(["number=7"]);
  });

  // `gh pr list` returns only 30 PRs unless told otherwise.
  it("searches past the default page of open PRs", () => {
    const { calls } = run(resolveStep.run, { EVENT_NAME: "workflow_run", HEAD_SHA: SHA, PR_LIST });
    expect(calls).toEqual([expect.stringContaining("pr list --state open --limit 200 ")]);
  });

  it("evaluates nothing when no open PR still has that head", () => {
    const { outputs } = run(resolveStep.run, {
      EVENT_NAME: "workflow_run",
      HEAD_SHA: "c".repeat(40),
      PR_LIST,
    });
    expect(outputs).toEqual(["number="]);
  });

  // workflow_run holds a write token: base checkout only.
  it("never checks out the PR head", () => {
    const checkouts = evaluate.steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0].with).toEqual({ "persist-credentials": false });
  });
});

describe("merge-queue auto-merge enqueuer accepts a dispatch from a dispatched CI run", () => {
  it("takes a PR number and runs only from main", () => {
    expect(mergeQueue.on.workflow_dispatch.inputs.pr_number.required).toBe(false);
    expect(resolveStep.env.INPUT_PR_NUMBER).toBe("${{ inputs.pr_number }}");
    expect(condition).toContain("github.event_name == 'workflow_dispatch'");
    expect(condition).toContain("inputs.pr_number != ''");
    expect(condition).toContain("github.ref == 'refs/heads/main'");
  });

  it("evaluates the dispatched PR number", () => {
    const { outputs } = run(resolveStep.run, {
      EVENT_NAME: "workflow_dispatch",
      INPUT_PR_NUMBER: "7",
    });
    expect(outputs).toEqual(["number=7"]);
  });

  it("rejects a value that is not a PR number", () => {
    expect(() =>
      run(resolveStep.run, { EVENT_NAME: "workflow_dispatch", INPUT_PR_NUMBER: "7\nx=1" })
    ).toThrow();
  });
});

describe("ci.yml asks merge-queue.yml again after a dispatched run", () => {
  const job = ci.jobs["e2e-dispatch"];
  const step = job.steps.find((s) => s.run?.includes("merge-queue.yml"));
  const env = { REPO: "o/r", PR_NUMBER: "7" };

  it("does so only after CI Gate passed and a PR was found at this head", () => {
    expect(job.needs).toContain("ci-gate");
    expect(job.if).toContain("needs.ci-gate.result == 'success'");
    // !cancelled(): a failed earlier step must not skip the retry.
    expect(step.if).toBe("${{ !cancelled() && steps.pr.outputs.number != '' }}");
  });

  it("dispatches the main copy of merge-queue.yml for a labelled PR", () => {
    const { calls } = run(step.run, { ...env, LABELS: "has-pr\nauto-merge" });
    expect(calls).toContain("workflow run merge-queue.yml --repo o/r --ref main -f pr_number=7");
  });

  it("spends no runner on a PR without the auto-merge label", () => {
    const { calls } = run(step.run, { ...env, LABELS: "has-pr\nno-auto-merge" });
    expect(calls.filter((c) => c.startsWith("workflow run"))).toEqual([]);
  });
});
