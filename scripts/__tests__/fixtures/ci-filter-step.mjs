import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { getJob, getStep, loadWorkflow } from "../../lib/workflow.mjs";
import { stubGate } from "./gh-gate-stub.mjs";

export const CI = loadWorkflow("ci.yml");
export const FILTER_STEP = getStep(getJob(CI, "prepare"), "Check for code changes");

/**
 * Run `prepare`'s real filter step under bash in a throwaway git repo.
 *
 * Shared by `ci-push-rialto-scope.test.mjs` and `ci-push-container-scope.test.mjs`:
 * both pin a push-side scope computed by the same step, so both need the same
 * harness. Extracted when the container scope was added (#12379) rather than
 * copied, so a change to how the step is invoked cannot drift between them.
 */
export function runFilter({
  files,
  event = "push",
  before = "HEAD~1",
  baseRef = "",
  prefix = "ci-filter-",
  ...gate
}) {
  const sandbox = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args) => execFileSync("git", args, { cwd: sandbox, encoding: "utf8" });
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  // A base commit holding every path the push will touch, so the diff below is
  // a modification and never an add of an untracked tree.
  const seed = ["README.md", ...files];
  for (const file of seed) {
    mkdirSync(join(sandbox, dirname(file)), { recursive: true });
    writeFileSync(join(sandbox, file), "base\n");
  }
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  const baseSha = git("rev-parse", "HEAD").trim();
  // The pull_request path diffs `origin/$BASE_REF`...HEAD, so give it one.
  if (baseRef) git("update-ref", `refs/remotes/origin/${baseRef}`, baseSha);
  for (const file of files) writeFileSync(join(sandbox, file), "changed\n");
  git("add", "-A");
  git("commit", "--quiet", "--allow-empty", "-m", "push");

  const outputPath = join(sandbox, "github-output");
  writeFileSync(outputPath, "");
  const stepPath = join(sandbox, "step.sh");
  writeFileSync(stepPath, FILTER_STEP.run);
  const resolvedBefore = before === "HEAD~1" ? baseSha : before;
  const gh = stubGate(sandbox, gate);
  const result = spawnSync("bash", ["-e", stepPath], {
    cwd: sandbox,
    encoding: "utf8",
    env: {
      ...process.env,
      ...gh.env,
      EVENT_NAME: event,
      BASE_REF: baseRef,
      PUSH_BEFORE: resolvedBefore,
      GITHUB_OUTPUT: outputPath,
    },
  });
  const outputs = Object.fromEntries(
    readFileSync(outputPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=", 2))
  );
  return {
    outputs,
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
    baseSha,
    ghCalls: gh.calls(),
  };
}
