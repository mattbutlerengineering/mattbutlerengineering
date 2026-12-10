import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";
import { REPOSITORY, UNPROVEN_GATES, stubGate } from "./fixtures/gh-gate-stub.mjs";

const CI = loadWorkflow("ci.yml");
const REPO_ROOT = resolve(import.meta.dirname, "../..");
const FILTER_STEP = getStep(getJob(CI, "prepare"), "Check for code changes");

/**
 * `prepare`'s filter is what decides which of `ci.yml`'s jobs run, and it had
 * one short-circuit for every non-`pull_request` event. These suites run the
 * real step under bash over a throwaway git repo, so the pathspecs, the
 * fail-open branches and the gate lookup are all under test rather than
 * described in a comment.
 *
 * `has_rialto=true` was set for every non-`pull_request` event,
 * so `Storybook browser tests (rialto)` ran on EVERY push to `main` — measured
 * 86.7% of them (52 of the 60 newest) touching nothing the suite reads, at
 * 1.73 billed min/push = ~155 billed min/day (#10009).
 *
 * The suite's verdict is a pure function of the tree: the job checks out,
 * installs, and runs `node scripts/storybook-test-gate.mjs`, which spawns
 * rialto's own vitest browser project. It publishes nothing, writes no
 * baseline and feeds no cache, so a push that changes none of its inputs
 * cannot change its result.
 *
 * Two things make narrowing it safe, and both are pinned here rather than
 * asserted in a comment:
 *
 *   - the path list must COVER the suite's real inputs, including rialto's
 *     workspace dependency closure (`packages/config`, which rialto's
 *     `tsconfig.json` and `vitest.config.ts` extend, was missing from it — a
 *     gap on the pull_request side too);
 *   - the push computation must fail OPEN. An unusable before-SHA (a new
 *     branch's all-zeros, a force-push whose old tip is gone) or a failing
 *     `git diff` must run the suite, never skip it.
 */

/** Run the real filter step under bash in a throwaway git repo. */
function runFilter({ files, event = "push", before = "HEAD~1", baseRef = "", ...gate }) {
  const sandbox = mkdtempSync(join(tmpdir(), "ci-push-rialto-"));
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

describe("ci.yml scopes the rialto Storybook suite on a push to main", () => {
  it("skips it for a push touching nothing the suite reads", () => {
    const { outputs, status } = runFilter({ files: ["apps/hospitality/src/page.tsx"] });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("false");
  });

  it("runs it for a push touching packages/rialto", () => {
    const { outputs, status } = runFilter({ files: ["packages/rialto/src/Button.tsx"] });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("true");
  });

  it("runs it for a push touching rialto's workspace dependency closure", () => {
    // `packages/config` supplies the vitest preset and the tsconfig rialto
    // extends, so it can change how the stories transpile and run.
    const { outputs, status } = runFilter({ files: ["packages/config/vitest/react.js"] });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("true");
  });

  it("runs it for a push touching the gate script or an install input", () => {
    // Root `package.json` carries `packageManager`, which decides the pnpm
    // that installs the suite, and the job pins no `version` of its own.
    for (const file of [
      "scripts/storybook-test-gate.mjs",
      "pnpm-lock.yaml",
      "package.json",
      ".npmrc",
    ]) {
      const { outputs } = runFilter({ files: [file] });
      expect(outputs.has_rialto, file).toBe("true");
    }
  });

  it("leaves has_code, has_container_changes and has_backend true on a push", () => {
    // Only the rialto scope narrows. Every other output keeps the behaviour
    // the deploy chain and the Postgres block depend on.
    const { outputs } = runFilter({ files: ["apps/hospitality/src/page.tsx"] });
    expect(outputs.has_code).toBe("true");
    expect(outputs.has_container_changes).toBe("true");
    expect(outputs.has_backend).toBe("true");
  });
});

// A push that skips the suite still publishes a green `CI Gate`. Over a commit
// whose suite failed, that reads as recovery (#11729).
describe("the suite is skipped on a push only on top of a green CI Gate", () => {
  const appPush = (options) => runFilter({ files: ["apps/hospitality/src/page.tsx"], ...options });

  for (const [label, options] of UNPROVEN_GATES) {
    it(`runs the suite when ${label}`, () => {
      const { outputs, status } = appPush(options);
      expect(status).toBe(0);
      expect(outputs.has_rialto).toBe("true");
    });
  }

  it("skips it when the before-SHA's latest CI Gate check runs are green", () => {
    const { outputs, baseSha, ghCalls } = appPush();
    expect(outputs.has_rialto).toBe("false");
    expect(ghCalls).toHaveLength(1);
    expect(ghCalls[0]).toContain(
      `api repos/${REPOSITORY}/commits/${baseSha}/check-runs?check_name=CI%20Gate&filter=latest`
    );
  });

  it("does not look up a gate when the diff alone runs the suite", () => {
    const { ghCalls } = runFilter({ files: ["packages/rialto/src/Button.tsx"] });
    expect(ghCalls).toEqual([]);
  });

  it("does not look up a gate on a pull request", () => {
    const { ghCalls } = appPush({ event: "pull_request", baseRef: "main" });
    expect(ghCalls).toEqual([]);
  });

  it("gives prepare the token and only the added checks: read permission", () => {
    expect(FILTER_STEP.env.GH_TOKEN).toBe("${{ github.token }}");
    expect(getJob(CI, "prepare").permissions).toEqual({ contents: "read", checks: "read" });
  });
});

describe("the push scope fails open", () => {
  it("runs the suite when the before-SHA is all zeros", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "0000000000000000000000000000000000000000",
    });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("true");
  });

  it("runs the suite when the before-SHA is not in the checkout", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "dead00beef00dead00beef00dead00beef00dead",
    });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("true");
  });

  it("runs the suite when the before-SHA is empty", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "",
    });
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("true");
  });

  it("runs the suite for a non-push, non-pull_request event", () => {
    // merge_group and workflow_dispatch carry no pushed range at all.
    for (const event of ["merge_group", "workflow_dispatch"]) {
      const { outputs } = runFilter({ files: ["apps/hospitality/src/page.tsx"], event });
      expect(outputs.has_rialto, event).toBe("true");
    }
  });
});

/**
 * The same hardcode hid `has_code` as well: `prepare` set it `true` for every
 * non-`pull_request` event, so `Static Checks`, `Build`, both `Test` legs and
 * `Report CI Health` ran on EVERY push to `main` — measured 8.0% of them
 * (16 of the 200 newest) touching nothing outside markdown, docs and the
 * paths the trigger already ignores, at 12.00 billed min each (#10009).
 *
 * `ci.yml`'s own `push:` trigger comment has promised this since #4787 —
 * "such a push runs only prepare + docs-format + containers + ci-gate" — and
 * `report-health`'s `has_code` guard (which exists so a docs-only push cannot
 * write health that masks a red code run) was unreachable while the hardcode
 * stood.
 *
 * Protection is preserved, not traded: `docs-format` is gated on
 * `has_code != 'true'` and runs the same `pnpm check:prettier` that the Build
 * chain's `pnpm repo-audit` calls, plus the cursorrules, instruction-budget
 * and skill-source guards. Everything else the skipped jobs read is
 * byte-identical to the before-SHA, which the gate below proves was green.
 */
describe("ci.yml scopes the has_code chain on a push to main", () => {
  it("sets has_code false for a push touching only markdown", () => {
    for (const file of ["docs/guide.md", "packages/rialto/README.md", ".claude/rules/x.md"]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_code, file).toBe("false");
    }
  });

  it("sets has_code true for a push touching code", () => {
    const { outputs, status } = runFilter({ files: ["apps/hospitality/src/page.tsx"] });
    expect(status).toBe(0);
    expect(outputs.has_code).toBe("true");
  });

  it("sets has_code true for a push mixing code and docs", () => {
    const { outputs } = runFilter({ files: ["docs/guide.md", "services/users/src/app.ts"] });
    expect(outputs.has_code).toBe("true");
  });

  it("keeps has_container_changes and has_backend true on a docs-only push", () => {
    // `Container Checks` is the control this change is measured against, and
    // the Postgres block's gate is not what this diff narrows.
    const { outputs } = runFilter({ files: ["docs/guide.md"] });
    expect(outputs.has_container_changes).toBe("true");
    expect(outputs.has_backend).toBe("true");
  });

  it("runs the has_code chain when the before-SHA's gate is unproven", () => {
    // A skip publishes a green `CI Gate`, and `Deploy Services` waits on that
    // status: over a red tip, a docs-only push would read as recovery (#11729).
    for (const [label, options] of UNPROVEN_GATES) {
      const { outputs, status } = runFilter({ files: ["docs/guide.md"], ...options });
      expect(status, label).toBe(0);
      expect(outputs.has_code, label).toBe("true");
    }
  });

  it("runs the has_code chain when the pushed range is unusable", () => {
    for (const before of [
      "0000000000000000000000000000000000000000",
      "dead00beef00dead00beef00dead00beef00dead",
      "",
    ]) {
      const { outputs, status } = runFilter({ files: ["docs/guide.md"], before });
      expect(status, before).toBe(0);
      expect(outputs.has_code, before).toBe("true");
    }
  });

  it("runs the has_code chain for a non-push, non-pull_request event", () => {
    for (const event of ["merge_group", "workflow_dispatch"]) {
      const { outputs } = runFilter({ files: ["docs/guide.md"], event });
      expect(outputs.has_code, event).toBe("true");
    }
  });

  it("reads the before-SHA's gate at most once for both scopes", () => {
    // Both scopes need the same precondition; paying for it twice would spend
    // an API call per push for nothing.
    const { ghCalls, baseSha } = runFilter({ files: ["docs/guide.md"] });
    expect(ghCalls).toHaveLength(1);
    expect(ghCalls[0]).toContain(
      `api repos/${REPOSITORY}/commits/${baseSha}/check-runs?check_name=CI%20Gate&filter=latest`
    );
  });

  it("decides has_code identically on a push and on a pull request", () => {
    // One exclusion list serves both scopes, so neither can drift from the
    // other: a push must never skip the chain for a change a PR runs it for.
    for (const files of [
      ["docs/guide.md"],
      ["README.md"],
      ["apps/hospitality/src/page.tsx"],
      ["package.json"],
      ["docs/guide.md", "services/users/src/app.ts"],
    ]) {
      const push = runFilter({ files });
      const pr = runFilter({ files, event: "pull_request", baseRef: "main" });
      expect(push.outputs.has_code, files.join()).toBe(pr.outputs.has_code);
    }
  });
});

describe("the pull_request scope still reads the shared path list", () => {
  // The push scope and the pull_request scope now diff one declaration, and
  // this is the required path: a broken pathspec here skips the suite on every
  // PR, which is the one failure mode a speed change may never introduce.
  const pr = (files) => runFilter({ files, event: "pull_request", baseRef: "main" });

  it("runs the suite for a rialto change and for its workspace closure", () => {
    for (const file of ["packages/rialto/src/Button.tsx", "packages/config/vitest/react.js"]) {
      const { outputs, status } = pr([file]);
      expect(status, file).toBe(0);
      expect(outputs.has_rialto, file).toBe("true");
    }
  });

  it("skips the suite for a change touching nothing it reads", () => {
    const { outputs, status } = pr(["apps/hospitality/src/page.tsx"]);
    expect(status).toBe(0);
    expect(outputs.has_rialto).toBe("false");
    expect(outputs.has_code).toBe("true");
  });

  it("sets has_code false for a docs-only pull request", () => {
    const { outputs, status } = pr(["docs/guide.md"]);
    expect(status).toBe(0);
    expect(outputs.has_code).toBe("false");
  });
});

/**
 * The guard that keeps the skip honest as the repo moves: the path list has to
 * cover what the suite actually reads. Derived from the workspace, never from
 * the workflow, so the two sides cannot agree by construction.
 */
describe("the rialto path list covers the suite's inputs", () => {
  /** The paths the filter diffs for the rialto scope, parsed out of the step. */
  function rialtoPaths() {
    const match = FILTER_STEP.run.match(/^\s*RIALTO_PATHS=\(([^)]*)\)/m);
    if (!match) {
      throw new Error("could not parse the RIALTO_PATHS array out of ci.yml's filter step");
    }
    const paths = match[1]
      .split(/\s+/)
      .map((p) => p.replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1"))
      .filter(Boolean);
    // A regex that stopped matching would narrow this list in silence, so pin
    // that the parse really produced the list and not a fragment of it.
    expect(paths).toContain("packages/rialto/");
    expect(paths.length).toBeGreaterThanOrEqual(5);
    return paths;
  }

  const covers = (paths, file) =>
    paths.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));

  it("covers rialto's whole workspace dependency closure, not just its direct deps", () => {
    // Walked transitively: today `@mbe/config` declares no workspace
    // dependency of its own, so a one-level read would pass while the closure
    // outgrew the list. The walk means the guard says what it claims.
    const closure = new Set();
    const queue = ["packages/rialto"];
    while (queue.length) {
      const dir = queue.shift();
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, dir, "package.json"), "utf8"));
      for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (!String(range).startsWith("workspace:") || closure.has(name)) continue;
          closure.add(name);
          queue.push(workspaceDirFor(name));
        }
      }
    }
    expect(closure.size).toBeGreaterThan(0);

    const paths = rialtoPaths();
    for (const name of closure) {
      const dir = workspaceDirFor(name);
      expect(covers(paths, `${dir}/probe.ts`), `${name} (${dir}) is not covered`).toBe(true);
    }
  });

  it("covers the install inputs", () => {
    // The job runs `pnpm/action-setup` with no pinned `version`, so the root
    // manifest's `packageManager` decides which pnpm installs the suite, and
    // `.npmrc` carries settings the lockfile does not all mirror.
    //
    // This is NOT the container scope's set: that one also lists
    // `pnpm-workspace.yaml` and `patches/`, which the rialto scope omits
    // because pnpm records a catalog's specifier and a patch's hash in
    // `pnpm-lock.yaml`, and it does not list `.npmrc`. What is checked
    // against the container line is only that root `package.json` is still
    // treated as an install input there, so the two cannot diverge on that
    // point in silence.
    const container = FILTER_STEP.run.match(/^\s*CONTAINER_CHANGES=.*$/m)?.[0];
    expect(container, "could not find the CONTAINER_CHANGES line").toBeTruthy();
    const installInputs = ["pnpm-lock.yaml", "package.json", ".npmrc"].filter(
      (file) => file === ".npmrc" || container.includes(file)
    );
    expect(installInputs).toContain("package.json");

    const paths = rialtoPaths();
    for (const file of installInputs) {
      expect(covers(paths, file), `${file} is not covered`).toBe(true);
    }
  });

  it("covers the gate script and the reporter it spawns", () => {
    const paths = rialtoPaths();
    const gate = "scripts/storybook-test-gate.mjs";
    expect(covers(paths, gate)).toBe(true);
    // The gate names its reporter itself; read it there rather than repeat it.
    const reporters = readFileSync(join(REPO_ROOT, gate), "utf8").match(
      /scripts\/lib\/[\w.-]+\.mjs/g
    );
    for (const reporter of new Set(reporters ?? [])) {
      expect(covers(paths, reporter), `${reporter} is not covered`).toBe(true);
    }
  });
});

/** Locate a workspace package's directory by name, without resolving it. */
function workspaceDirFor(name) {
  for (const root of ["packages", "apps", "services"]) {
    const rootDir = join(REPO_ROOT, root);
    if (!existsSync(rootDir)) continue;
    for (const entry of execFileSync("ls", [rootDir], { encoding: "utf8" }).split("\n")) {
      if (!entry) continue;
      const manifest = join(rootDir, entry, "package.json");
      if (!existsSync(manifest)) continue;
      if (JSON.parse(readFileSync(manifest, "utf8")).name === name) return `${root}/${entry}`;
    }
  }
  throw new Error(`no workspace package named ${name}`);
}
