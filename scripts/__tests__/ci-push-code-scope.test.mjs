import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const FILTER_STEP = getStep(getJob(CI, "prepare"), "Check for code changes");

/**
 * `prepare`'s filter set `has_code=true` for every non-`pull_request` event, so
 * a docs-only push to `main` ran Static Checks, Build, every Test leg and
 * Report CI Health — the jobs `ci.yml`'s own header comment says such a push
 * skips. Measured over the 200 newest `main`-push runs (#10009): 16 were
 * docs-only (8.0%) and billed 17.44 billed min each, 11.81 of it in jobs gated
 * on `has_code`.
 *
 * The push scope and the pull_request scope must diff ONE declaration, because
 * the two sides agreeing is the whole claim: a docs-only push is classified
 * exactly as a docs-only pull request is, and `docs-format` (which runs when
 * `has_code != 'true'`) is what keeps the prettier check on it (#5787, #8396).
 *
 * The push computation must fail OPEN: an unusable before-SHA (a new branch's
 * all-zeros, a force-push whose old tip is gone) or a failing `git diff` runs
 * the full chain, never skips it.
 *
 * A skip is only safe on top of a proven tree. Deploy Services, the revert
 * watchdog and the baselines all read a green `CI Gate` on `main` as "healthy",
 * so a docs-only push skips only when the before-SHA already has a successful
 * `CI Gate` check run; a red, pending, missing or unreadable one runs the full
 * chain.
 */

const REPOSITORY = "owner/repo";

const gateRun = (conclusion, status = "completed") => ({ name: "CI Gate", status, conclusion });

/**
 * A `gh` that answers only the check-runs lookup, feeding the fixture through
 * the step's own `--jq` expression so that expression is under test too.
 */
function writeGhStub() {
  const binDir = mkdtempSync(join(tmpdir(), "ci-push-code-gh-"));
  writeFileSync(
    join(binDir, "gh"),
    [
      "#!/usr/bin/env bash",
      'printf "%s\\n" "$*" >> "$GH_CALLS"',
      'if [ "$GH_FIXTURE" = "api-error" ]; then echo \'{"message":"Forbidden"}\'; exit 1; fi',
      'while [ "$#" -gt 0 ] && [ "$1" != "--jq" ]; do shift; done',
      'printf "%s" "$GH_FIXTURE" | jq -r "$2"',
      "",
    ].join("\n"),
    { mode: 0o755 }
  );
  return binDir;
}

// Written once: macOS stalls on the first exec of every new script.
const GH_STUB_DIR = writeGhStub();

/** Run the real filter step under bash in a throwaway git repo. */
function runFilter({
  files,
  event = "push",
  before = "HEAD~1",
  baseRef = "",
  checkRuns = [gateRun("success")],
  apiError = false,
}) {
  const sandbox = mkdtempSync(join(tmpdir(), "ci-push-code-"));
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
  const ghCallsPath = join(sandbox, "gh-calls");
  writeFileSync(ghCallsPath, "");
  const result = spawnSync("bash", ["-e", stepPath], {
    cwd: sandbox,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${GH_STUB_DIR}:${process.env.PATH}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GH_CALLS: ghCallsPath,
      GH_FIXTURE: apiError ? "api-error" : JSON.stringify({ check_runs: checkRuns }),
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
  const ghCalls = readFileSync(ghCallsPath, "utf8");
  return { outputs, status: result.status, stderr: result.stderr, baseSha, ghCalls };
}

describe("ci.yml scopes has_code on a push to main", () => {
  it("sets has_code false for a push touching only docs and markdown", () => {
    for (const file of ["docs/routines/mbe-dev-speed.md", "README.md", "AGENTS.md"]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_code, file).toBe("false");
    }
  });

  it("sets has_code false for the same non-code paths the pull_request scope excludes", () => {
    // The push trigger's own `paths-ignore` only covers `*.png`, `.gitignore`
    // and `LICENSE`, deliberately NOT docs — so these reach the filter.
    for (const file of [".gitignore", "LICENSE", "docs/architecture/notes.png"]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_code, file).toBe("false");
    }
  });

  it("sets has_code true for a push touching code", () => {
    for (const file of [
      "apps/hospitality/src/page.tsx",
      "packages/rialto/src/Button.tsx",
      "scripts/dev-speed-report.mjs",
      ".github/workflows/ci.yml",
      "pnpm-lock.yaml",
    ]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_code, file).toBe("true");
    }
  });

  it("sets has_code true for a push mixing docs with one code file", () => {
    const { outputs, status } = runFilter({
      files: ["docs/guide.md", "services/users/src/index.ts"],
    });
    expect(status).toBe(0);
    expect(outputs.has_code).toBe("true");
  });

  it("leaves has_container_changes and has_backend true on a push", () => {
    // Only the has_code scope narrows here. The container scans and Build's
    // Postgres block keep the behaviour the deploy chain depends on.
    const { outputs } = runFilter({ files: ["docs/guide.md"] });
    expect(outputs.has_container_changes).toBe("true");
    expect(outputs.has_backend).toBe("true");
  });
});

describe("the has_code push scope fails open", () => {
  for (const [label, before] of [
    ["all zeros", "0000000000000000000000000000000000000000"],
    ["not in the checkout", "dead00beef00dead00beef00dead00beef00dead"],
    ["empty", ""],
  ]) {
    it(`runs the full chain when the before-SHA is ${label}`, () => {
      const { outputs, status } = runFilter({ files: ["docs/guide.md"], before });
      expect(status).toBe(0);
      expect(outputs.has_code).toBe("true");
    });
  }

  it("runs the full chain for a non-push, non-pull_request event", () => {
    // merge_group and workflow_dispatch carry no pushed range at all.
    for (const event of ["merge_group", "workflow_dispatch"]) {
      const { outputs } = runFilter({ files: ["docs/guide.md"], event });
      expect(outputs.has_code, event).toBe("true");
    }
  });
});

describe("a docs-only push skips only on top of a green CI Gate", () => {
  const docsPush = (options) => runFilter({ files: ["docs/guide.md"], ...options });

  const unproven = [
    ["the previous commit was red", { checkRuns: [gateRun("failure")] }],
    ["the previous run was cancelled", { checkRuns: [gateRun("cancelled")] }],
    ["the previous gate was skipped", { checkRuns: [gateRun("skipped")] }],
    ["the previous gate is still running", { checkRuns: [gateRun(null, "in_progress")] }],
    ["one of two gate runs failed", { checkRuns: [gateRun("success"), gateRun("failure")] }],
    ["the previous commit has no CI Gate", { checkRuns: [] }],
    ["the lookup errors", { apiError: true }],
  ];

  for (const [label, options] of unproven) {
    it(`runs the full chain when ${label}`, () => {
      const { outputs, status } = docsPush(options);
      expect(status).toBe(0);
      expect(outputs.has_code).toBe("true");
      // The rialto suite is part of the chain: the red may be its own.
      expect(outputs.has_rialto).toBe("true");
    });
  }

  it("asks for the before-SHA's latest CI Gate check runs", () => {
    const { outputs, baseSha, ghCalls } = docsPush();
    expect(outputs.has_code).toBe("false");
    expect(outputs.has_rialto).toBe("false");
    expect(ghCalls).toContain(
      `api repos/${REPOSITORY}/commits/${baseSha}/check-runs?check_name=CI%20Gate&filter=latest`
    );
  });

  it("does not look up a gate for a push that touches code", () => {
    const { ghCalls } = runFilter({ files: ["services/users/src/index.ts"] });
    expect(ghCalls).toBe("");
  });

  it("gives prepare the token and only the added checks: read permission", () => {
    expect(FILTER_STEP.env.GH_TOKEN).toBe("${{ github.token }}");
    expect(getJob(CI, "prepare").permissions).toEqual({ contents: "read", checks: "read" });
  });
});

describe("the push and pull_request scopes diff one declaration", () => {
  // Two literal pathspecs would drift, and a drift here is invisible: the two
  // events would classify the same tree differently, and only the cheaper one
  // (push) would be wrong in the unsafe direction.
  it("declares the code pathspec once and uses it on both paths", () => {
    const run = FILTER_STEP.run;
    const declaration = run.match(/^\s*CODE_PATHSPEC=\(([^)]*)\)/m);
    expect(
      declaration,
      "could not parse a CODE_PATHSPEC array out of ci.yml's filter step"
    ).toBeTruthy();
    // Every exclusion the pull_request scope relied on must be in it.
    for (const spec of [":!*.md", ":!docs/", ":!*.png", ":!.gitignore", ":!LICENSE"]) {
      expect(declaration[1]).toContain(spec);
    }
    // Both arms expand the array; neither re-lists the exclusions inline.
    expect(run.match(/"\$\{CODE_PATHSPEC\[@\]\}"/g) ?? []).toHaveLength(2);
    expect(run).not.toMatch(/CODE_CHANGES=.*':!\*\.md'/);
  });

  it("classifies a docs-only tree the same way on both events", () => {
    const push = runFilter({ files: ["docs/guide.md"] });
    const pr = runFilter({ files: ["docs/guide.md"], event: "pull_request", baseRef: "main" });
    expect(push.outputs.has_code).toBe("false");
    expect(pr.outputs.has_code).toBe("false");
  });

  it("classifies a code tree the same way on both events", () => {
    const file = "apps/hospitality/src/page.tsx";
    const push = runFilter({ files: [file] });
    const pr = runFilter({ files: [file], event: "pull_request", baseRef: "main" });
    expect(push.outputs.has_code).toBe("true");
    expect(pr.outputs.has_code).toBe("true");
  });
});
