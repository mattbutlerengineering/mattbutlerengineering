/**
 * Regression test for #12008: `.claude/hooks/pre-push-typecheck.sh` typechecked
 * the payload `cwd` (the main checkout) even when the command pushed another
 * tree via `cd <dir> && git push` or `git -C <dir> push`.
 *
 * Real temp git repos (an origin, a main checkout, a linked worktree) plus a
 * fake `pnpm` on PATH that records the cwd it ran in. The fake fails whenever
 * it runs in the main checkout, standing in for that tree's broken WIP.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  chmodSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HOOK = join(REPO_ROOT, ".claude", "hooks", "pre-push-typecheck.sh");

const GIT_ENV = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(cwd, ...args) {
  const result = spawnSync(
    "git",
    ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args],
    {
      encoding: "utf8",
      env: { ...process.env, ...GIT_ENV },
    }
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function writeFakePnpm(fixture, { worktreeFails = false } = {}) {
  const fakePnpm = join(fixture.bin, "pnpm");
  const brokenTree = worktreeFails ? fixture.worktree : fixture.main;
  writeFileSync(
    fakePnpm,
    `#!/usr/bin/env bash\npwd -P >> "${fixture.cwdLog}"\n[ "$(pwd -P)" = "${brokenTree}" ] && exit 1\nexit 0\n`
  );
  chmodSync(fakePnpm, 0o755);
}

/** @param {{ worktreeFails?: boolean }} [options] */
function makeFixture({ worktreeFails = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pre-push-tc-")));
  const origin = join(root, "origin.git");
  const main = join(root, "main");
  const worktree = join(root, "wt");

  git(root, "init", "--bare", "--initial-branch=main", origin);
  git(root, "clone", origin, main);
  writeFileSync(join(main, "README.md"), "hi");
  git(main, "add", "README.md");
  git(main, "commit", "-m", "init");
  git(main, "push", "origin", "HEAD:main");
  git(main, "fetch", "origin");

  git(main, "worktree", "add", "-b", "feat", worktree, "origin/main");
  mkdirSync(join(worktree, "src"));
  writeFileSync(join(worktree, "src", "a.ts"), "export const a = 1;");
  git(worktree, "add", "src/a.ts");
  git(worktree, "commit", "-m", "add ts");

  // Both trees look installed; only the main checkout is "broken".
  mkdirSync(join(main, "node_modules"));
  mkdirSync(join(worktree, "node_modules"));

  const bin = join(root, "bin");
  mkdirSync(bin);
  const cwdLog = join(root, "pnpm-cwd.log");
  const fixture = { root, main, worktree, bin, cwdLog };
  writeFakePnpm(fixture, { worktreeFails });

  return fixture;
}

let mutatingCounter = 0;

/**
 * Fast per-test fixture for mutating tests: attaches a fresh linked worktree
 * to `base.main` instead of creating a brand-new bare origin + clone + push.
 */
function makeMutatingFixture(base, { worktreeFails = false } = {}) {
  const idx = ++mutatingCounter;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pre-push-tc-mut-")));
  const worktree = join(root, "wt");
  const branch = `feat-mut-${idx}`;

  git(base.main, "worktree", "add", "-b", branch, worktree, "origin/main");
  mkdirSync(join(worktree, "src"));
  writeFileSync(join(worktree, "src", "a.ts"), "export const a = 1;");
  git(worktree, "add", "src/a.ts");
  git(worktree, "commit", "-m", "add ts");
  mkdirSync(join(worktree, "node_modules"));

  const bin = join(root, "bin");
  mkdirSync(bin);
  const cwdLog = join(root, "pnpm-cwd.log");
  const fixture = { root, main: base.main, worktree, bin, cwdLog, branch };
  writeFakePnpm(fixture, { worktreeFails });
  return fixture;
}

function tryGit(cwd, ...args) {
  spawnSync(
    "git",
    ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args],
    { encoding: "utf8", env: { ...process.env, ...GIT_ENV } }
  );
}

function cleanupMutatingFixture(base, fixture) {
  tryGit(base.main, "worktree", "remove", "--force", fixture.worktree);
  rmSync(fixture.root, { recursive: true, force: true });
  tryGit(base.main, "worktree", "prune");
  tryGit(base.main, "branch", "-D", fixture.branch);
}
function runHook(fixture, command, { cwd = fixture.main, env = {} } = {}) {
  const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd });
  return spawnSync("bash", [HOOK], {
    input: payload,
    encoding: "utf8",
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: REPO_ROOT,
      PATH: `${fixture.bin}:${process.env.PATH}`,
      ...env,
    },
  });
}

const ranIn = (fixture) =>
  existsSync(fixture.cwdLog) ? readFileSync(fixture.cwdLog, "utf8").trim().split("\n") : [];

describe("pre-push-typecheck.sh target tree (#12008)", () => {
  /** Shared read-only repo fixture for tests that never mutate the git tree. */
  let shared;
  let fixture;

  beforeAll(() => {
    shared = makeFixture();
  }, 120_000);

  afterAll(() => {
    if (shared) rmSync(shared.root, { recursive: true, force: true });
    shared = undefined;
  });

  beforeEach(() => {
    rmSync(shared.cwdLog, { force: true });
    writeFakePnpm(shared, { worktreeFails: false });
  });

  afterEach(() => {
    if (fixture) cleanupMutatingFixture(shared, fixture);
    fixture = undefined;
  });

  it("typechecks the worktree named by a leading `cd <dir> &&`", () => {
    const result = runHook(shared, `cd ${shared.worktree} && git push origin HEAD`);
    expect(result.status).toBe(0);
    expect(ranIn(shared)).toEqual([shared.worktree]);
  });

  it("typechecks the worktree named by `git -C <dir> push`", () => {
    const result = runHook(shared, `git -C ${shared.worktree} push origin HEAD`);
    expect(result.status).toBe(0);
    expect(ranIn(shared)).toEqual([shared.worktree]);
  });

  it("uses the last of several `cd` targets joined by && or ;", () => {
    const result = runHook(
      shared,
      `cd ${shared.main} && cd ${shared.worktree}; git push origin HEAD`
    );
    expect(result.status).toBe(0);
    expect(ranIn(shared)).toEqual([shared.worktree]);
  });

  it("still blocks (exit 2) on a type error in the pushed tree", () => {
    writeFakePnpm(shared, { worktreeFails: true });
    const result = runHook(shared, `cd ${shared.worktree} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("typecheck failed");
  });

  it("falls back to payload cwd when the cd target does not exist", () => {
    const result = runHook(shared, "cd /nonexistent/dir-12008 && git push origin HEAD", {
      cwd: shared.worktree,
    });
    expect(result.status).toBe(0);
    expect(ranIn(shared)).toEqual([shared.worktree]);
  });

  it.each([
    ["a subshell", (dir) => `(cd ${dir} && ls); git push origin HEAD`],
    ["a brace group", (dir) => `{ cd ${dir}; ls; }; git push origin HEAD`],
    ["a plain cd", (dir) => `cd ${dir} && git push origin HEAD`],
  ])(
    "falls back to payload cwd when the cd target exists but is not a git repo (%s)",
    (_name, build) => {
      // shared.bin is a real directory outside every repo: resolving into it must not skip the check.
      const result = runHook(shared, build(shared.bin), {
        cwd: shared.worktree,
      });
      expect(result.status).toBe(0);
      expect(ranIn(shared)).toEqual([shared.worktree]);
    }
  );

  it("keeps using payload cwd when the command names no tree", () => {
    const result = runHook(shared, "git push origin HEAD", { cwd: shared.worktree });
    expect(result.status).toBe(0);
    expect(ranIn(shared)).toEqual([shared.worktree]);
  });

  it("leaves non-push commands, --no-verify and SKIP_PUSH_TYPECHECK alone", () => {
    writeFakePnpm(shared, { worktreeFails: true });
    const wt = shared.worktree;
    expect(runHook(shared, `cd ${wt} && git status`).status).toBe(0);
    expect(runHook(shared, `cd ${wt} && git push --no-verify`).status).toBe(0);
    expect(
      runHook(shared, `cd ${wt} && git push`, { env: { SKIP_PUSH_TYPECHECK: "1" } }).status
    ).toBe(0);
    expect(ranIn(shared)).toEqual([]);
  });

  it("runs both lint and typecheck in one turbo invocation on code changes", () => {
    const argvLog = join(shared.root, "pnpm-argv.log");
    rmSync(argvLog, { force: true });
    writeFileSync(
      join(shared.bin, "pnpm"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${argvLog}"\nexit 0\n`
    );
    chmodSync(join(shared.bin, "pnpm"), 0o755);

    const result = runHook(shared, `cd ${shared.worktree} && git push origin HEAD`);
    expect(result.status).toBe(0);
    const args = readFileSync(argvLog, "utf8");
    expect(args).toContain("turbo run typecheck lint --continue");
  });

  it("runs scripts/run-repo-audit.mjs and scripts/select-targeted-pin-tests.mjs in parallel when present, blocking on failure", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    mkdirSync(join(wt, "scripts"), { recursive: true });
    writeFileSync(
      join(wt, "scripts", "run-repo-audit.mjs"),
      'console.error("audit boom"); process.exit(1);\n'
    );
    writeFileSync(
      join(wt, "scripts", "select-targeted-pin-tests.mjs"),
      'console.log("pin ok"); process.exit(0);\n'
    );
    git(wt, "add", "scripts");
    git(wt, "commit", "-m", "add stub scripts");

    const result = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("repo-audit");
  });

  it("runs repo-audit even on non-TS diffs (e.g., workflow or markdown changes)", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    // Reset worktree to origin/main and commit only a markdown + stub repo-audit change
    git(wt, "reset", "--hard", "origin/main");
    mkdirSync(join(wt, "scripts"), { recursive: true });
    writeFileSync(join(wt, "docs.md"), "hello\n");
    writeFileSync(
      join(wt, "scripts", "run-repo-audit.mjs"),
      'console.error("markdown audit failed"); process.exit(1);\n'
    );
    git(wt, "add", "docs.md", "scripts/run-repo-audit.mjs");
    git(wt, "commit", "-m", "docs only with audit");

    const result = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("repo-audit");
  });

  it("skips duplicate checks when a matching pre-commit tree-hash pass stamp matches HEAD^{tree}+base", () => {
    fixture = makeMutatingFixture(shared, { worktreeFails: true });
    const wt = fixture.worktree;
    const gitDir = git(wt, "rev-parse", "--path-format=absolute", "--git-dir");
    const headTree = git(wt, "rev-parse", "HEAD^{tree}");
    const baseSha = git(wt, "rev-parse", "origin/main");
    writeFileSync(join(gitDir, "precheck-pass-sha"), `tree:${headTree}|${baseSha}\n`);

    const skipped = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(skipped.status).toBe(0);
    expect(ranIn(fixture)).toEqual([]);

    // Any additional committed edit changes HEAD^{tree}, failing closed and running the hook
    writeFileSync(join(wt, "src", "a.ts"), "export const a = 2;\n");
    git(wt, "add", "src/a.ts");
    git(wt, "commit", "-m", "post-precheck edit");
    const changed = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(changed.status).toBe(2);
    expect(ranIn(fixture)).toEqual([wt]);
  });

  it("skips duplicate checks when a matching clean-tree precheck pass stamp exists for HEAD+base", () => {
    fixture = makeMutatingFixture(shared, { worktreeFails: true });
    const wt = fixture.worktree;
    const gitDir = git(wt, "rev-parse", "--path-format=absolute", "--git-dir");
    const headSha = git(wt, "rev-parse", "HEAD");
    const baseSha = git(wt, "rev-parse", "origin/main");
    writeFileSync(join(gitDir, "precheck-pass-sha"), `${headSha}|${baseSha}\n`);

    const skipped = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(skipped.status).toBe(0);
    expect(ranIn(fixture)).toEqual([]);

    // Dirty tree invalidates the stamp and re-runs the full check (which fails on worktreeFails)
    writeFileSync(join(wt, "src", "dirty.ts"), "export const d = 1;\n");
    const dirty = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(dirty.status).toBe(2);
    expect(ranIn(fixture)).toEqual([wt]);
  });

  it("runs knip with heap bump when knip.jsonc exists and blocks on failure, unless SKIP_PUSH_KNIP=1", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    writeFileSync(join(wt, "knip.jsonc"), "{}\n");
    git(wt, "add", "knip.jsonc");
    git(wt, "commit", "-m", "add knip config");

    const argvLog = join(fixture.root, "knip-argv.log");
    writeFileSync(
      join(fixture.bin, "pnpm"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${argvLog}"\nif [[ "$*" == "check:knip" ]]; then echo "knip boom" >&2; exit 1; fi\nexit 0\n`
    );
    chmodSync(join(fixture.bin, "pnpm"), 0o755);

    const blocked = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain("knip");
    expect(readFileSync(argvLog, "utf8")).toContain("check:knip");

    rmSync(argvLog, { force: true });
    const skipped = runHook(fixture, `cd ${wt} && git push origin HEAD`, {
      env: { SKIP_PUSH_KNIP: "1" },
    });
    expect(skipped.status).toBe(0);
    expect(readFileSync(argvLog, "utf8")).not.toContain("check:knip");
  });

  it("runs run-repo-audit.test.mjs when scripts/run-repo-audit.mjs and the test exist, blocking on failure", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    mkdirSync(join(wt, "scripts", "__tests__"), { recursive: true });
    writeFileSync(join(wt, "scripts", "run-repo-audit.mjs"), "process.exit(0);\n");
    writeFileSync(join(wt, "scripts", "__tests__", "run-repo-audit.test.mjs"), "// stub\n");
    git(wt, "add", "scripts");
    git(wt, "commit", "-m", "add audit manifest test");

    writeFileSync(
      join(fixture.bin, "pnpm"),
      `#!/usr/bin/env bash\nif [[ "$*" == *"run-repo-audit.test.mjs"* ]]; then echo "manifest drift" >&2; exit 1; fi\nexit 0\n`
    );
    chmodSync(join(fixture.bin, "pnpm"), 0o755);

    const result = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("repo-audit-manifest");
  });

  it("runs api-mocks-staff-get-coverage.test.ts when hospitality src changes, blocking on failure", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    mkdirSync(join(wt, "apps", "hospitality", "src"), { recursive: true });
    mkdirSync(join(wt, "apps", "hospitality", "e2e", "fixtures"), { recursive: true });
    writeFileSync(join(wt, "apps", "hospitality", "src", "hook.ts"), "export const h = 1;\n");
    writeFileSync(
      join(wt, "apps", "hospitality", "e2e", "fixtures", "api-mocks-staff-get-coverage.test.ts"),
      "// stub\n"
    );
    git(wt, "add", "apps");
    git(wt, "commit", "-m", "add hospitality hook and api-mock guard");

    writeFileSync(
      join(fixture.bin, "pnpm"),
      `#!/usr/bin/env bash\nif [[ "$*" == *"api-mocks-staff-get-coverage.test.ts"* ]]; then echo "unmocked endpoint" >&2; exit 1; fi\nexit 0\n`
    );
    chmodSync(join(fixture.bin, "pnpm"), 0o755);

    const result = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("hospitality-api-mocks");
  });

  it("tells the user to run pnpm bootstrap:worktree when node_modules is missing", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    rmSync(join(wt, "node_modules"), { recursive: true, force: true });

    const result = runHook(fixture, `cd ${wt} && git push origin HEAD`);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("pnpm bootstrap:worktree");
    expect(result.stderr).not.toContain("pnpm install --frozen-lockfile");
  });

  it("enables MBE_TYPECHECK_ENGINE=tsgo locally when node_modules/.bin/tsgo is executable, and honors explicit override", () => {
    fixture = makeMutatingFixture(shared);
    const wt = fixture.worktree;
    const envLog = join(fixture.root, "pnpm-engine.log");
    writeFileSync(
      join(fixture.bin, "pnpm"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "\${MBE_TYPECHECK_ENGINE:-<unset>}" >> "${envLog}"\nexit 0\n`
    );
    chmodSync(join(fixture.bin, "pnpm"), 0o755);

    // Without tsgo binary, leave MBE_TYPECHECK_ENGINE unset.
    const withoutTsgo = runHook(fixture, `cd ${wt} && git push origin HEAD`, {
      env: { MBE_TYPECHECK_ENGINE: "" },
    });
    expect(withoutTsgo.status).toBe(0);
    expect(readFileSync(envLog, "utf8").trim()).toBe("<unset>");

    // With executable node_modules/.bin/tsgo, enable tsgo automatically.
    rmSync(envLog, { force: true });
    const tsgoBin = join(wt, "node_modules", ".bin", "tsgo");
    mkdirSync(join(wt, "node_modules", ".bin"), { recursive: true });
    writeFileSync(tsgoBin, "#!/usr/bin/env bash\nexit 0\n");
    chmodSync(tsgoBin, 0o755);

    const withTsgo = runHook(fixture, `cd ${wt} && git push origin HEAD`, {
      env: { MBE_TYPECHECK_ENGINE: "" },
    });
    expect(withTsgo.status).toBe(0);
    expect(readFileSync(envLog, "utf8").trim()).toBe("tsgo");

    // Explicit MBE_TYPECHECK_ENGINE=tsc overrides auto-enablement.
    rmSync(envLog, { force: true });
    const forcedTsc = runHook(fixture, `cd ${wt} && git push origin HEAD`, {
      env: { MBE_TYPECHECK_ENGINE: "tsc" },
    });
    expect(forcedTsc.status).toBe(0);
    expect(readFileSync(envLog, "utf8").trim()).toBe("tsc");
  });
});
