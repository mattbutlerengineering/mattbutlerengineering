import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";
import { mapResultToState } from "../e2e-commit-status.mjs";

/**
 * Duplicate and stale E2E dispatches (#11272). The `e2e-dispatch` steps are run
 * for real under bash against a fake `gh` that serves fixtures through `jq`.
 */
const CI = loadWorkflow("ci.yml");
const job = getJob(CI, "e2e-dispatch");

const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$GH_LOG"
[ "$1" = "workflow" ] && exit 0
filter=""
path=""
method=GET
while [ $# -gt 0 ]; do
  case "$1" in
    --jq) filter="$2"; shift ;;
    -X) method="$2"; shift ;;
    /repos/*) path="$1" ;;
  esac
  shift
done
[ "$method" = "POST" ] && exit 0
case "$path" in
  */pulls)
    [ -n "$PULLS_ERROR" ] && { echo "$PULLS_ERROR" >&2; exit 1; }
    fixture="$PULLS" ;;
  */pulls/*/commits*) fixture="$PR_COMMITS" ;;
  *) fixture="[]" ;;
esac
printf '%s' "$fixture" | jq -r "$filter"
`;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runStep(name, env, fromJob = job) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-dispatch-"));
  dirs.push(dir);
  const gh = join(dir, "gh");
  writeFileSync(gh, FAKE_GH);
  chmodSync(gh, 0o755);
  const log = join(dir, "gh.log");
  const output = join(dir, "output");
  writeFileSync(log, "");
  writeFileSync(output, "");
  execFileSync("bash", ["-e", "-c", getStep(fromJob, name).run], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_LOG: log,
      GITHUB_OUTPUT: output,
      REPO: "owner/repo",
      OWNER: "owner",
      BRANCH: "feature",
      ...env,
    },
    stdio: "pipe",
  });
  return { calls: readFileSync(log, "utf8"), output: readFileSync(output, "utf8") };
}

describe("a late dispatched CI run on an older SHA (#11272 case 2)", () => {
  const find = (pulls) =>
    runStep("Find the open PR into main", { HEAD_SHA: "new", PULLS: JSON.stringify(pulls) });

  it("passes the PR on when the run's SHA is still the PR head", () => {
    expect(find([{ number: 7, head: { sha: "new" } }]).output).toBe("number=7\n");
  });

  it("drops the PR when its head has moved, so nothing is dispatched or posted", () => {
    expect(find([{ number: 7, head: { sha: "newer" } }]).output).toBe("number=\n");
  });

  it("drops a branch with no open PR", () => {
    expect(find([]).output).toBe("number=\n");
  });

  it("compares against the SHA this run executed", () => {
    expect(getStep(job, "Find the open PR into main").env.HEAD_SHA).toBe("${{ github.sha }}");
  });
});

describe("a re-run of an old pull_request CI run (#11280)", () => {
  const afterCi = getJob(loadWorkflow("e2e-after-ci.yml"), "dispatch");
  const STEP = "Dispatch e2e.yml on the PR branch";
  const env = { HEAD_BRANCH: "feature", HEAD_SHA: "new", PR_NUMBER: "7" };
  const calls = (pulls) => runStep(STEP, { ...env, PULLS: JSON.stringify(pulls) }, afterCi).calls;

  it("fails the step when the PR lookup fails, rather than skipping E2E in silence", () => {
    expect(() => runStep(STEP, { ...env, PULLS_ERROR: "HTTP 502" }, afterCi)).toThrow(/HTTP 502/);
  });

  it("dispatches when the run's SHA is still the PR head", () => {
    expect(calls([{ number: 7, draft: false, head: { sha: "new" } }])).toContain(
      "workflow run e2e.yml"
    );
  });

  it("skips draft PRs so batching commits on a draft spends zero E2E runners", () => {
    expect(calls([{ number: 7, draft: true, head: { sha: "new" } }])).not.toContain("workflow run");
  });

  it("dispatches nothing when the PR head has moved", () => {
    expect(calls([{ number: 7, head: { sha: "newer" } }])).not.toContain("workflow run");
  });

  it("dispatches nothing when the branch has no open PR", () => {
    expect(calls([])).not.toContain("workflow run");
  });

  it("looks up open PRs by this repo's branch, whatever the base", () => {
    const found = calls([]);
    expect(found).toContain("state=open -f head=owner:feature");
    expect(found).not.toContain("base=");
    expect(getStep(afterCi, STEP).env.OWNER).toBe("${{ github.repository_owner }}");
  });
});

describe("a Dependabot branch with a person's commits (#11272 case 3)", () => {
  const bot = { sha: "a", author: { type: "Bot" } };
  const exempt = (commits) =>
    runStep("Publish exempt Hospitality E2E status", {
      HEAD_SHA: "new",
      PR_NUMBER: "7",
      PR_COMMITS: JSON.stringify(commits),
    }).calls;

  it("posts the exempt success when every commit is a bot's", () => {
    expect(exempt([bot, bot])).toContain("-X POST /repos/owner/repo/statuses/new");
  });

  it("posts nothing when a person authored a commit", () => {
    expect(exempt([bot, { sha: "b", author: { type: "User" } }])).not.toContain("-X POST");
  });

  it("posts nothing when a commit's author is unknown", () => {
    expect(exempt([bot, { sha: "b", author: null }])).not.toContain("-X POST");
  });

  it("reads every page of the PR's commits", () => {
    expect(exempt([bot])).toContain("--paginate /repos/owner/repo/pulls/7/commits");
    expect(getStep(job, "Publish exempt Hospitality E2E status").env.PR_NUMBER).toBe(
      "${{ steps.pr.outputs.number }}"
    );
  });
});

/**
 * Case 1 is ACCEPTED, not fixed: a person-dispatched CI run plus a
 * `pull_request` run on one SHA dispatch `e2e.yml` twice. The cost is runner
 * minutes in a rare case; the final status is still right, because of the
 * invariants pinned here. Skipping the second dispatch would need a reliable
 * "E2E already started" signal, and a wrong skip leaves a SHA with no status.
 */
describe("two dispatches for one SHA end on the second run's status (#11272 case 1)", () => {
  const E2E = loadWorkflow("e2e.yml");

  it("both dispatchers pass the PR number, so both runs share one concurrency group", () => {
    const afterCi = getJob(loadWorkflow("e2e-after-ci.yml"), "dispatch");
    const dispatchers = [
      getStep(job, "Dispatch e2e.yml on the branch"),
      getStep(afterCi, "Dispatch e2e.yml on the PR branch"),
    ];
    for (const step of dispatchers) expect(step.run).toContain('pr_number="$PR_NUMBER"');
    expect(E2E.concurrency).toEqual({
      group: "e2e-${{ inputs.pr_number || github.ref }}",
      "cancel-in-progress": true,
    });
  });

  it("the cancelled run reports `error`, and the replacing run starts at `pending`", () => {
    expect(getJob(E2E, "hospitality-e2e-result").if).toContain("always()");
    expect(mapResultToState("cancelled")).toBe("error");
    const publish = getStep(getJob(E2E, "changes"), "Publish pending and skipped suite statuses");
    expect(publish.run).toContain("result=pending");
  });
});

describe("workflow-lint dispatch for bot PRs (#13167)", () => {
  const STEP = "Dispatch workflow-lint.yml on the branch";

  it("is gated with !cancelled() and an open PR number", () => {
    const step = getStep(job, STEP);
    expect(step).not.toBeNull();
    expect(step.if).toContain("!cancelled()");
    expect(step.if).toContain("steps.pr.outputs.number != ''");
  });

  it("dispatches workflow-lint.yml on the PR branch", () => {
    const { calls } = runStep(STEP, { PR_NUMBER: "7" });
    expect(calls).toContain("workflow run workflow-lint.yml --repo owner/repo --ref feature");
  });

  it("emits a warning and exits 0 when gh workflow run fails on an older branch", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-dispatch-"));
    dirs.push(dir);
    const gh = join(dir, "gh");
    writeFileSync(gh, "#!/usr/bin/env bash\necho 'HTTP 422' >&2\nexit 1\n");
    chmodSync(gh, 0o755);
    const output = execFileSync("bash", ["-e", "-c", getStep(job, STEP).run], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        REPO: "owner/repo",
        BRANCH: "older-branch",
        PR_NUMBER: "7",
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(output).toContain("::warning::Could not dispatch workflow-lint.yml on older-branch");
  });
});
