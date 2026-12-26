/**
 * Contract tests for how `.claude/settings.json` hooks receive their input.
 *
 * Two layers:
 *   1. Unit — the scripts/hook-input.mjs adapter against the measured payload shape.
 *   2. Seam — every Edit/Write hook command in the real `.claude/settings.json`
 *      is executed for real, inside a throwaway sandbox, with a stub `npx` on
 *      PATH. That catches the #3631 regression class directly: an empty path
 *      must make each hook a no-op, never an unbounded `prettier --write ""`
 *      across the whole working directory.
 *
 * The sandbox is the safety net — `cwd` is a temp dir, so even a hook that did
 * fan out to "format everything" would hit the fixtures here and fail the
 * assertions rather than dirty the repo.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  chmodSync,
  symlinkSync,
  realpathSync,
  cpSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { extractHookField, extractHookFilePath, parseHookPayload } from "../hook-input.mjs";

/** Generous ceiling: these tests spawn real subprocesses under a loaded CI box. */
const SEAM_TIMEOUT_MS = 60_000;

/**
 * Async equivalent of `spawnSync(..., { encoding: "utf8" })` so independent
 * subprocess seam tests run concurrently across CPU cores via `describe.concurrent`.
 */
function runProcess(cmd, args, { cwd, env, input } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => {
      resolvePromise({ status, stdout, stderr });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SETTINGS_PATH = join(REPO_ROOT, ".claude", "settings.json");

const settings = JSON.parse(readFileSync(SETTINGS_PATH, "utf8"));

const EDIT_TOOLS = ["Edit", "Write", "MultiEdit"];
const matchesTool = (entry, tool) => new RegExp(`^(?:${entry.matcher ?? ""})$`).test(tool);

/** Every `command` hook whose matcher applies to any file-editing tool call. */
function writeHookCommands() {
  const events = [...(settings.hooks?.PreToolUse ?? []), ...(settings.hooks?.PostToolUse ?? [])];
  return events
    .filter((entry) => EDIT_TOOLS.some((tool) => matchesTool(entry, tool)))
    .flatMap((entry) => entry.hooks ?? [])
    .filter((hook) => hook.type === "command")
    .map((hook) => hook.command);
}

const commandContaining = (needle) => writeHookCommands().find((cmd) => cmd.includes(needle));

const payloadFor = (filePath) =>
  JSON.stringify({
    session_id: "test-session",
    hook_event_name: "PostToolUse",
    tool_name: "Write",
    tool_input: filePath === undefined ? { content: "x" } : { file_path: filePath, content: "x" },
    tool_use_id: "toolu_test",
  });

const UGLY_JS = "const   a={b:1,   c:2}\n";
const UGLY_RC = '{"semi":   true}\n';

describe("extractHookFilePath", () => {
  it("reads the path from the measured stdin payload shape", () => {
    expect(extractHookFilePath(payloadFor("/repo/src/a.ts"))).toBe("/repo/src/a.ts");
  });

  it.each([
    ["empty stdin", ""],
    ["whitespace only", "   \n"],
    ["malformed JSON", "{not json"],
    ["payload with no tool_input", '{"tool_name":"Write"}'],
    ["tool_input with no file_path", '{"tool_input":{"content":"x"}}'],
    ["non-string file_path", '{"tool_input":{"file_path":42}}'],
  ])("returns an empty string for %s", (_label, payload) => {
    expect(extractHookFilePath(payload)).toBe("");
  });
});

describe("extractHookField", () => {
  it("reads tool_name from the top of the envelope", () => {
    expect(extractHookField(payloadFor("/a.ts"), "tool_name")).toBe("Write");
  });

  // The Bash-tool hooks still broken under the fictional $CLAUDE_BASH_COMMAND
  // must be able to adopt this adapter without changing it.
  it("reads a Bash command out of tool_input", () => {
    const payload = JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "git push --force" },
    });
    expect(extractHookField(payload, "command")).toBe("git push --force");
  });

  it("returns an empty string for an unknown field", () => {
    expect(extractHookField(payloadFor("/a.ts"), "nope")).toBe("");
  });

  // The envelope's top-level `cwd` is the only field that tells a hook which
  // TREE a tool call runs in: hooks themselves always run with CWD =
  // $CLAUDE_PROJECT_DIR = the main checkout, even for a worktree-isolated
  // subagent (measured 2026-10-15).
  it("reads the session working directory from the top of the envelope", () => {
    const payload = JSON.stringify({
      ...JSON.parse(payloadFor("/a.ts")),
      cwd: "/repo/.claude/worktrees/agent-x",
    });
    expect(extractHookField(payload, "cwd")).toBe("/repo/.claude/worktrees/agent-x");
  });
});

describe("parseHookPayload", () => {
  it("returns the parsed envelope", () => {
    expect(parseHookPayload('{"tool_name":"Write"}')).toEqual({ tool_name: "Write" });
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["empty stdin", ""],
    ["a JSON scalar", "42"],
  ])("returns null for %s", (_label, payload) => {
    expect(parseHookPayload(payload)).toBeNull();
  });
});

describe(".claude/settings.json hook contract", () => {
  it("is valid JSON with a hooks block", () => {
    expect(settings.hooks).toBeTypeOf("object");
    expect(writeHookCommands().length).toBeGreaterThan(0);
  });

  // #10495: MultiEdit edits files too, so every edit-handling PostToolUse entry must match it.
  it("wires the post-edit dispatcher under a matcher covering every editing tool", () => {
    const entry = (settings.hooks?.PostToolUse ?? []).find((e) =>
      (e.hooks ?? []).some((h) => h.command.includes("post-edit.sh"))
    );
    expect(entry).toBeDefined();
    for (const tool of EDIT_TOOLS) {
      expect(matchesTool(entry, tool), `${tool} not matched by ${entry.matcher}`).toBe(true);
    }
    const editEntries = (settings.hooks?.PostToolUse ?? []).filter((e) =>
      ["Edit", "Write"].some((tool) => matchesTool(e, tool))
    );
    for (const e of editEntries) {
      expect(matchesTool(e, "MultiEdit"), `PostToolUse ${e.matcher} misses MultiEdit`).toBe(true);
    }
  });

  it("references no CLAUDE_FILE_PATH variable (Claude Code never exports one)", () => {
    const offenders = writeHookCommands().filter((cmd) => cmd.includes("CLAUDE_FILE_PATH"));
    expect(offenders).toEqual([]);
  });

  it("guards every formatter invocation behind a non-empty path check", () => {
    // Formatter calls live in the post-edit dispatcher (#9068); any settings.json
    // entry that still inlines `npx` must keep its own guard.
    for (const cmd of writeHookCommands().filter((c) => c.includes("npx "))) {
      expect(cmd).toContain('[ -n "$FILE" ]');
    }
    const dispatcher = readFileSync(join(REPO_ROOT, ".claude", "hooks", "post-edit.sh"), "utf8");
    const guardAt = dispatcher.indexOf('[ -n "$FILE" ] || exit 0');
    expect(guardAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(dispatcher.indexOf("npx prettier"));
    expect(guardAt).toBeLessThan(dispatcher.indexOf("npx eslint"));
  });
});

describe.concurrent("hook seam: an empty file path is a no-op", () => {
  async function withWriteSandbox(fn) {
    const sandbox = mkdtempSync(join(tmpdir(), "hook-file-path-"));
    const npxLog = join(sandbox, "npx-calls.log");

    writeFileSync(join(sandbox, "a.js"), UGLY_JS);
    writeFileSync(join(sandbox, ".prettierrc"), UGLY_RC);

    // Stub `npx`, `prettier`, and `eslint` so a formatter fan-out is observable without touching the network.
    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    const stub = join(bin, "npx");
    writeFileSync(
      stub,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(npxLog)}\nexit 0\n`
    );
    chmodSync(stub, 0o755);
    const prettierStub = join(bin, "prettier");
    writeFileSync(
      prettierStub,
      `#!/usr/bin/env bash\nprintf 'prettier %s\\n' "$*" >> ${JSON.stringify(npxLog)}\nexit 0\n`
    );
    chmodSync(prettierStub, 0o755);
    const eslintStub = join(bin, "eslint");
    writeFileSync(
      eslintStub,
      `#!/usr/bin/env bash\nprintf 'eslint %s\\n' "$*" >> ${JSON.stringify(npxLog)}\nexit 0\n`
    );
    chmodSync(eslintStub, 0o755);

    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      CLAUDE_PROJECT_DIR: REPO_ROOT,
      PRETTIER_BIN: prettierStub,
      ESLINT_BIN: eslintStub,
    };

    const run = (command, payload) =>
      runProcess("bash", ["-c", command], { cwd: sandbox, env, input: payload });

    try {
      return await fn({ sandbox, npxLog, run });
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }

  it.each([
    ["a payload with no file_path", payloadFor(undefined)],
    ["completely empty stdin", ""],
  ])(
    "runs no formatter given %s",
    async (_label, payload) => {
      await withWriteSandbox(async ({ sandbox, npxLog, run }) => {
        const commands = writeHookCommands();
        const results = await Promise.all(commands.map((command) => run(command, payload)));
        for (let i = 0; i < commands.length; i += 1) {
          const command = commands[i];
          const result = results[i];
          // Security guards fail closed on an unusable (empty) payload (#12831).
          const failsClosed =
            payload === "" &&
            (command.includes("BLOCK: Do not edit .env files") ||
              command.includes("secret-scan.mjs"));
          expect(result.status, `unexpected exit: ${command}\n${result.stderr}`).toBe(
            failsClosed ? 2 : 0
          );
        }

        expect(existsSync(npxLog), "a formatter ran without an explicit file argument").toBe(false);
        expect(readFileSync(join(sandbox, "a.js"), "utf8")).toBe(UGLY_JS);
        expect(readFileSync(join(sandbox, ".prettierrc"), "utf8")).toBe(UGLY_RC);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "passes the real path through to prettier when one is present",
    async () => {
      await withWriteSandbox(async ({ sandbox, npxLog, run }) => {
        const target = join(sandbox, "a.js");
        const result = await run(commandContaining("post-edit.sh"), payloadFor(target));

        expect(result.status).toBe(0);
        expect(readFileSync(npxLog, "utf8")).toContain(
          `prettier --write --ignore-unknown ${target}`
        );
      });
    },
    SEAM_TIMEOUT_MS
  );
});

describe.concurrent("hook seam: the PreToolUse guard blocks protected paths", () => {
  const guard = () => commandContaining("BLOCK: Do not edit .env files");

  const runGuard = (filePath) =>
    runProcess("bash", ["-c", guard()], {
      cwd: REPO_ROOT,
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT },
      input: payloadFor(filePath),
    });

  it.each([
    ["a .env file", "/repo/services/users/.env", "Do not edit .env files"],
    ["the lockfile", "/repo/pnpm-lock.yaml", "Never edit pnpm-lock.yaml"],
    [
      "production Pulumi config",
      "/repo/infrastructure/pulumi/Pulumi.prod.yaml",
      "Production Pulumi config",
    ],
  ])(
    "blocks %s with exit 2",
    async (_label, filePath, message) => {
      const result = await runGuard(filePath);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
    },
    SEAM_TIMEOUT_MS
  );

  it.each([
    ["ordinary source", "/repo/apps/gen/src/App.tsx"],
    ["an .env template", "/repo/services/users/.env.example"],
    ["a missing path", undefined],
  ])(
    "allows %s",
    async (_label, filePath) => {
      expect((await runGuard(filePath)).status).toBe(0);
    },
    SEAM_TIMEOUT_MS
  );

  // #10458: MultiEdit edits files too, so the guard's matcher must cover it.
  it(
    "is wired under a matcher that covers MultiEdit, with the same file_path payload",
    async () => {
      const entry = (settings.hooks?.PreToolUse ?? []).find((e) =>
        (e.hooks ?? []).some((h) => h.command === guard())
      );
      expect(entry).toBeDefined();
      for (const tool of ["Edit", "Write", "MultiEdit"]) {
        expect(new RegExp(`^(?:${entry.matcher})$`).test(tool)).toBe(true);
      }
      const multiEditPayload = JSON.stringify({
        tool_name: "MultiEdit",
        tool_input: {
          file_path: "/repo/pnpm-lock.yaml",
          edits: [{ old_string: "a", new_string: "b" }],
        },
      });
      const result = await runProcess("bash", ["-c", guard()], {
        cwd: REPO_ROOT,
        env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT },
        input: multiEditPayload,
      });
      expect(result.status).toBe(2);
    },
    SEAM_TIMEOUT_MS
  );

  // #10434: only an EXISTING migration.sql is protected; creating a new
  // (data-only) migration must be allowed.
  describe.concurrent("migration.sql", () => {
    async function withMigrationDir(fn) {
      const dir = mkdtempSync(join(tmpdir(), "hook-migration-"));
      mkdirSync(join(dir, "prisma", "migrations", "20260101_init"), { recursive: true });
      writeFileSync(join(dir, "prisma", "migrations", "20260101_init", "migration.sql"), "--\n");
      try {
        return await fn(dir);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    it(
      "blocks editing an existing migration with exit 2",
      async () => {
        await withMigrationDir(async (dir) => {
          const result = await runGuard(
            join(dir, "prisma", "migrations", "20260101_init", "migration.sql")
          );
          expect(result.status).toBe(2);
          expect(result.stderr).toContain("Do not edit existing migrations");
        });
      },
      SEAM_TIMEOUT_MS
    );

    it(
      "allows creating a new migration.sql",
      async () => {
        await withMigrationDir(async (dir) => {
          const result = await runGuard(
            join(dir, "prisma", "migrations", "20260202_data", "migration.sql")
          );
          expect(result.status).toBe(0);
        });
      },
      SEAM_TIMEOUT_MS
    );
  });
});
/** Every `command` hook whose matcher applies to a Bash tool call. */
function bashHookCommands() {
  const events = [...(settings.hooks?.PreToolUse ?? []), ...(settings.hooks?.PostToolUse ?? [])];
  return events
    .filter((entry) => new RegExp(entry.matcher ?? "").test("Bash"))
    .flatMap((entry) => entry.hooks ?? [])
    .filter((hook) => hook.type === "command")
    .map((hook) => hook.command);
}

const bashCommandContaining = (needle) => bashHookCommands().find((cmd) => cmd.includes(needle));

/**
 * The three hooks repaired off the fictional `$CLAUDE_BASH_COMMAND`.
 */
const REPAIRED_BASH_HOOKS = ["pre-bash-guard.sh", "pre-push-typecheck.sh", "verify-push-sha.sh"];

const bashPayloadFor = (command, cwd) =>
  JSON.stringify({
    session_id: "test-session",
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command, description: "test" },
    tool_use_id: "toolu_test",
    ...(cwd ? { cwd } : {}),
  });

describe.concurrent("hook seam: Bash hooks read the command from the stdin payload", () => {
  let templateRoot;
  let aheadTpl;
  let pushedWtTpl;
  let unpushedWtTpl;

  const git = (cwd, ...args) =>
    spawnSync(
      "git",
      [
        "-c",
        "user.email=hook-test@example.com",
        "-c",
        "user.name=hook-test",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd, encoding: "utf8" }
    );

  const rewritePathInFile = (filePath, fromPrefix, toPrefix) => {
    const content = readFileSync(filePath, "utf8");
    writeFileSync(filePath, content.replaceAll(fromPrefix, toPrefix));
  };

  beforeAll(() => {
    templateRoot = realpathSync(mkdtempSync(join(tmpdir(), "hook-bash-tpl-")));

    // 1) Ahead-of-origin template
    aheadTpl = join(templateRoot, "ahead");
    mkdirSync(aheadTpl);
    const aheadOrigin = join(aheadTpl, "origin.git");
    const aheadWork = join(aheadTpl, "work");
    git(aheadTpl, "init", "-q", "--bare", "-b", "main", aheadOrigin);
    git(aheadTpl, "init", "-q", "-b", "main", aheadWork);
    writeFileSync(join(aheadWork, "a.ts"), "export const a = 1;\n");
    git(aheadWork, "add", "a.ts");
    git(aheadWork, "commit", "-qm", "init");
    git(aheadWork, "remote", "add", "origin", aheadOrigin);
    git(aheadWork, "push", "-qu", "origin", "main");
    writeFileSync(join(aheadWork, "a.ts"), "export const a = 2;\n");
    git(aheadWork, "add", "a.ts");
    git(aheadWork, "commit", "-qm", "unpushed ts change");
    mkdirSync(join(aheadWork, "node_modules"));

    // 2) Pushed linked-worktree template
    pushedWtTpl = join(templateRoot, "pushed-wt");
    mkdirSync(pushedWtTpl);
    const pushedOrigin = join(pushedWtTpl, "origin.git");
    const pushedWork = join(pushedWtTpl, "work");
    const pushedTree = join(pushedWtTpl, "linked");
    git(pushedWtTpl, "init", "-q", "--bare", "-b", "main", pushedOrigin);
    git(pushedWtTpl, "init", "-q", "-b", "main", pushedWork);
    writeFileSync(join(pushedWork, "a.ts"), "export const a = 1;\n");
    git(pushedWork, "add", "a.ts");
    git(pushedWork, "commit", "-qm", "init");
    git(pushedWork, "remote", "add", "origin", pushedOrigin);
    git(pushedWork, "push", "-qu", "origin", "main");
    git(pushedWork, "checkout", "-qb", "local-only-branch");
    git(pushedWork, "worktree", "add", "-q", "-b", "feature", pushedTree, "main");
    writeFileSync(join(pushedTree, "b.ts"), "export const b = 1;\n");
    git(pushedTree, "add", "b.ts");
    git(pushedTree, "commit", "-qm", "worktree change");
    git(pushedTree, "push", "-q", "origin", "feature");

    // 3) Unpushed linked-worktree template (derived from #2)
    unpushedWtTpl = join(templateRoot, "unpushed-wt");
    cpSync(pushedWtTpl, unpushedWtTpl, { recursive: true });
    const unpushedWork = join(unpushedWtTpl, "work");
    const unpushedTree = join(unpushedWtTpl, "linked");
    rewritePathInFile(join(unpushedWork, ".git", "config"), pushedWtTpl, unpushedWtTpl);
    rewritePathInFile(join(unpushedTree, ".git"), pushedWtTpl, unpushedWtTpl);
    rewritePathInFile(
      join(unpushedWork, ".git", "worktrees", "linked", "gitdir"),
      pushedWtTpl,
      unpushedWtTpl
    );
    writeFileSync(join(unpushedTree, "b.ts"), "export const b = 2;\n");
    git(unpushedTree, "add", "b.ts");
    git(unpushedTree, "commit", "-qm", "unpushed worktree ts change");
    git(unpushedTree, "branch", "--set-upstream-to=origin/feature");
  }, 120_000);

  afterAll(() => {
    rmSync(templateRoot, { recursive: true, force: true });
  });

  async function withBashSandbox(fn) {
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "hook-bash-cmd-")));
    const pnpmLog = join(sandbox, "pnpm-calls.log");

    // The hooks resolve their input adapter via $CLAUDE_PROJECT_DIR, and
    // pre-bash-guard falls back to $CLAUDE_PROJECT_DIR/node_modules when the
    // payload names no cwd — so the project dir is the sandbox (no
    // node_modules), with the real hook and adapter sources linked in. Node realpaths the adapter on execution, so its
    // relative import of scripts/hook-input.mjs still resolves in the repo.
    symlinkSync(join(REPO_ROOT, ".claude"), join(sandbox, ".claude"));
    symlinkSync(join(REPO_ROOT, "scripts"), join(sandbox, "scripts"));

    // Stub `pnpm` (logs its args, exits 1) so the typecheck path is
    // observable — and observably blocking — without a real workspace.
    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    const stub = join(bin, "pnpm");
    writeFileSync(
      stub,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(pnpmLog)}\nexit 1\n`
    );
    chmodSync(stub, 0o755);

    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      CLAUDE_PROJECT_DIR: sandbox,
    };
    delete env.SKIP_BASH_GUARD;
    delete env.SKIP_PUSH_TYPECHECK;

    const run = (hookFile, payload, cwd = sandbox) =>
      runProcess("bash", ["-c", bashCommandContaining(hookFile)], {
        cwd,
        env,
        input: payload,
      });

    /** A work repo one unpushed .ts commit ahead of its bare origin. */
    function gitFixtureAheadOfOrigin() {
      cpSync(join(aheadTpl, "origin.git"), join(sandbox, "origin.git"), { recursive: true });
      cpSync(join(aheadTpl, "work"), join(sandbox, "work"), { recursive: true });
      const work = join(sandbox, "work");
      rewritePathInFile(join(work, ".git", "config"), aheadTpl, sandbox);
      return work;
    }

    function copyWorktreeTemplate(tplDir) {
      for (const sub of ["origin.git", "work", "linked"]) {
        cpSync(join(tplDir, sub), join(sandbox, sub), { recursive: true });
      }
      const work = join(sandbox, "work");
      const tree = join(sandbox, "linked");
      rewritePathInFile(join(work, ".git", "config"), tplDir, sandbox);
      rewritePathInFile(join(tree, ".git"), tplDir, sandbox);
      rewritePathInFile(join(work, ".git", "worktrees", "linked", "gitdir"), tplDir, sandbox);
      return { work, tree };
    }

    const gitFixtureWithPushedWorktree = () => copyWorktreeTemplate(pushedWtTpl);
    const gitFixtureWithUnpushedWorktreeChange = () => copyWorktreeTemplate(unpushedWtTpl);
    const mismatchedNvmrc = () =>
      writeFileSync(
        join(sandbox, ".nvmrc"),
        `${Number(process.versions.node.split(".")[0]) + 1}\n`
      );

    try {
      return await fn({
        sandbox,
        pnpmLog,
        env,
        run,
        gitFixtureAheadOfOrigin,
        gitFixtureWithPushedWorktree,
        gitFixtureWithUnpushedWorktreeChange,
        mismatchedNvmrc,
      });
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }

  it("wires all three repaired hooks in settings.json under a Bash matcher", () => {
    for (const hookFile of REPAIRED_BASH_HOOKS) {
      expect(bashCommandContaining(hookFile), `${hookFile} not wired for Bash`).toBeTruthy();
    }
  });

  it(
    "pre-bash-guard blocks `pnpm test` when node_modules is missing",
    async () => {
      await withBashSandbox(async ({ run }) => {
        const result = await run("pre-bash-guard.sh", bashPayloadFor("pnpm test"));
        expect(result.stderr).toContain("node_modules missing");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  // #10188: the PR budget gate, run offline through its PR_BUDGET_QUEUED_RUNS seam.
  it(
    "pre-bash-guard blocks a non-draft `gh pr create` while the CI queue is saturated",
    async () => {
      await withBashSandbox(async ({ env, run }) => {
        env.PR_BUDGET_QUEUED_RUNS = "9";
        const result = await run(
          "pre-bash-guard.sh",
          bashPayloadFor("gh pr create --title t --body b")
        );
        expect(result.stderr).toContain("PR budget");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard lets a draft PR through a saturated queue",
    async () => {
      await withBashSandbox(async ({ env, run }) => {
        env.PR_BUDGET_QUEUED_RUNS = "9";
        const result = await run(
          "pre-bash-guard.sh",
          bashPayloadFor("gh pr create --draft --title t")
        );
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard lets PR_BUDGET_OVERRIDE=1 through a saturated queue",
    async () => {
      await withBashSandbox(async ({ env, run }) => {
        env.PR_BUDGET_QUEUED_RUNS = "9";
        const result = await run(
          "pre-bash-guard.sh",
          bashPayloadFor("PR_BUDGET_OVERRIDE=1 gh pr create --title t")
        );
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck typechecks a `git push` with unpushed .ts changes and blocks on failure",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureAheadOfOrigin }) => {
        const work = gitFixtureAheadOfOrigin();
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor("git push origin HEAD"),
          work
        );
        expect(result.stderr).toContain("BLOCK: typecheck failed");
        expect(result.status).toBe(2);
        expect(readFileSync(pnpmLog, "utf8")).toContain("turbo run typecheck");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck typechecks a new branch with no upstream against origin/main (#9065)",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureAheadOfOrigin }) => {
        const work = gitFixtureAheadOfOrigin();
        git(work, "checkout", "-qb", "new-branch");
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor("git push -u origin HEAD"),
          work
        );
        expect(result.stderr).toContain("BLOCK: typecheck failed");
        expect(result.status).toBe(2);
        const calls = readFileSync(pnpmLog, "utf8");
        expect(calls).toContain("turbo");
        expect(calls).toContain("--filter=...[origin/main]");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck skips a new branch whose diff against origin/main has no .ts change (#9065)",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureAheadOfOrigin }) => {
        const work = gitFixtureAheadOfOrigin();
        git(work, "reset", "-q", "--hard", "origin/main");
        git(work, "checkout", "-qb", "docs-branch");
        writeFileSync(join(work, "README.md"), "docs\n");
        git(work, "add", "README.md");
        git(work, "commit", "-qm", "docs");
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor("git push -u origin HEAD"),
          work
        );
        expect(result.status).toBe(0);
        expect(existsSync(pnpmLog), "typechecked a docs-only branch").toBe(false);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha reports a push that did not land (remote behind local)",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureAheadOfOrigin }) => {
        const work = gitFixtureAheadOfOrigin();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("git push origin HEAD"),
          work
        );
        expect(result.stderr).toContain("did NOT land");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha stays silent for a pushed branch when the main checkout is on another branch",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        // Regression: the hook resolved the branch with `rev-parse --abbrev-ref
        // HEAD` in its own CWD, so a push from a linked worktree was checked
        // against the MAIN checkout's branch. That branch is typically not on
        // origin, producing "branch '<other>' not found on origin" after a push
        // that landed perfectly — and a guard that cries wolf gets ignored.
        const { work } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("git push -u origin feature"),
          work
        );
        expect(result.stderr, "false alarm on a push that landed").toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha still reports a branch that exists locally but never reached the remote",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        // The fix must not blind the hook. `local-only-branch` is real here — it
        // is the branch the main checkout sits on — but it was never pushed, so
        // naming it in the command is exactly the failure this guard exists for.
        const { work } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("git push -u origin local-only-branch"),
          work
        );
        expect(result.stderr).toContain("not found on");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha ignores a command that only mentions a push in its text",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        // Regression: the matcher was a bare substring test, so ANY command whose
        // text contained the words fired the hook — a heredoc writing this very
        // test file, a comment, an echo. Two of six false firings in one session
        // were this, not the worktree bug above.
        const { work } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor('echo "reminder: git push origin local-only-branch later"'),
          work
        );
        expect(result.stderr, "fired on a command that pushes nothing").toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha still fires for a real push after a shell separator",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        // The matcher must stay generous about where a push can appear: erring
        // toward firing is cheap, missing a push that silently failed is not.
        const { work } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("cd . && git push -u origin local-only-branch"),
          work
        );
        expect(result.stderr).toContain("not found on");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha verifies the worktree named by a leading `cd X &&`, not the payload cwd",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        // Regression (#9066): payload cwd is the main checkout, the push ran in
        // the worktree. A bare `HEAD` push used to read the main checkout's
        // branch and warn "not found on origin" after a push that landed.
        const { work, tree } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor(`cd ${tree} && git push -u origin HEAD`),
          work
        );
        expect(result.stderr, "false alarm on a worktree push").toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha verifies the worktree named by `git -C X push`",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        const { work, tree } = gitFixtureWithPushedWorktree();
        const [ok, bad] = await Promise.all([
          run("verify-push-sha.sh", bashPayloadFor(`git -C "${tree}" push -u origin HEAD`), work),
          run("verify-push-sha.sh", bashPayloadFor(`git -C ${work} push -u origin HEAD`), work),
        ]);
        expect(ok.stderr, "false alarm on a worktree push").toBe("");
        expect(ok.status).toBe(0);
        // Not blind: the form is now matched, so an unpushed branch still warns.
        expect(bad.stderr).toContain("not found on");
        expect(bad.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha skips quietly when the named tree cannot be resolved",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        const { work } = gitFixtureWithPushedWorktree();
        const commands = [
          "cd /nonexistent/tree && git push -u origin HEAD",
          "cd $WT && git push -u origin HEAD",
        ];
        const results = await Promise.all(
          commands.map((command) => run("verify-push-sha.sh", bashPayloadFor(command), work))
        );
        for (let i = 0; i < commands.length; i += 1) {
          expect(results[i].stderr, commands[i]).toBe("");
          expect(results[i].status, commands[i]).toBe(0);
        }
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha resolves a src:dst refspec against the remote side",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        const { work } = gitFixtureWithPushedWorktree();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("git push origin feature:feature"),
          work
        );
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard checks node_modules in the tree named by the payload cwd, not the project dir",
    async () => {
      await withBashSandbox(async ({ sandbox, run, gitFixtureWithPushedWorktree }) => {
        // Before the fix the guard read $CLAUDE_PROJECT_DIR/node_modules — the
        // main checkout's, which exist — and let `pnpm test` in a bare worktree
        // through: the exact case its own header says it blocks.
        mkdirSync(join(sandbox, "node_modules"));
        const { tree } = gitFixtureWithPushedWorktree();
        const result = await run("pre-bash-guard.sh", bashPayloadFor("pnpm test", tree));
        expect(result.stderr).toContain("node_modules missing");
        expect(result.stderr).toContain("pnpm bootstrap:worktree");
        expect(result.stderr).toContain("linked");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard allows `pnpm test` in an installed worktree even when the project dir is bare",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        const { tree } = gitFixtureWithPushedWorktree();
        mkdirSync(join(tree, "node_modules"));
        const result = await run("pre-bash-guard.sh", bashPayloadFor("pnpm test", tree));
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck typechecks the worktree named by the payload cwd, not the hook's own tree",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureWithUnpushedWorktreeChange }) => {
        // Before the fix the hook resolved upstream, unpushed commits and the
        // typecheck itself in its own CWD. For a push from a linked worktree
        // that is the main checkout — here on `local-only-branch` with no
        // upstream at all — so the guard exited 0 without typechecking anything.
        const { work, tree } = gitFixtureWithUnpushedWorktreeChange();
        mkdirSync(join(tree, "node_modules"));
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor("git push -u origin feature", tree),
          work
        );
        expect(result.stderr).toContain("BLOCK: typecheck failed");
        expect(result.status).toBe(2);
        expect(readFileSync(pnpmLog, "utf8")).toContain("turbo run typecheck");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck blocks with the install hint when the pushed tree has no node_modules",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureWithUnpushedWorktreeChange }) => {
        // Reachable only now that the hook looks at the right tree: a worktree
        // that never ran `pnpm install` cannot typecheck, and "fix the type
        // errors above" would blame the wrong thing.
        const { work, tree } = gitFixtureWithUnpushedWorktreeChange();
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor("git push origin feature", tree),
          work
        );
        expect(result.stderr).toContain("node_modules missing");
        expect(result.status).toBe(2);
        expect(existsSync(pnpmLog), "typecheck ran in a tree with no node_modules").toBe(false);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-push-typecheck ignores a command that only mentions a push in its text",
    async () => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureAheadOfOrigin }) => {
        // Same bare-substring regression verify-push-sha fixed: a heredoc or
        // echo containing the words ran a 30-60s typecheck for nothing.
        const work = gitFixtureAheadOfOrigin();
        const result = await run(
          "pre-push-typecheck.sh",
          bashPayloadFor('echo "reminder: git push origin main later"'),
          work
        );
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(existsSync(pnpmLog), "typechecked a command that pushes nothing").toBe(false);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha resolves a bare `git push` against the worktree named by the payload cwd",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithUnpushedWorktreeChange }) => {
        // Closes the residual the hook's own header recorded: a bare push names
        // no branch, so HEAD is the only answer — and the hook's HEAD was the
        // main checkout's, reporting on `local-only-branch` after a worktree push.
        const { work, tree } = gitFixtureWithUnpushedWorktreeChange();
        const result = await run("verify-push-sha.sh", bashPayloadFor("git push", tree), work);
        expect(result.stderr).toContain("remote 'feature' is BEHIND local");
        expect(result.stderr).not.toContain("local-only-branch");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "verify-push-sha parses the git push segment in compound commands (git fetch origin main && git push origin feature)",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithUnpushedWorktreeChange }) => {
        const { work, tree } = gitFixtureWithUnpushedWorktreeChange();
        const result = await run(
          "verify-push-sha.sh",
          bashPayloadFor("git fetch origin main && git push origin feature", tree),
          work
        );
        expect(result.stderr).toContain("remote 'feature' is BEHIND local");
        expect(result.stderr).not.toContain("'main'");
        expect(result.status).toBe(2);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard Check 3 detects inert hooks in a linked worktree even when the main checkout has .husky/_ populated",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureWithPushedWorktree }) => {
        const { work, tree } = gitFixtureWithPushedWorktree();
        mkdirSync(join(work, ".husky", "_"), { recursive: true });
        writeFileSync(join(work, ".husky", "_", "pre-commit"), "#!/bin/sh\n");
        git(work, "config", "core.hooksPath", ".husky/_");
        // The linked worktree has NO .husky/_ directory, so relative core.hooksPath is inert there.
        const result = await run(
          "pre-bash-guard.sh",
          bashPayloadFor("git commit -m test", tree),
          work
        );
        expect(result.status).toBe(0);
        const output = JSON.parse(result.stdout);
        expect(output.hookSpecificOutput.additionalContext).toContain("Git hooks are inert");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "worktree-bootstrap-hint reads cwd from stdin JSON for linked worktree subagents",
    async () => {
      await withBashSandbox(async ({ gitFixtureWithPushedWorktree }) => {
        const { work, tree } = gitFixtureWithPushedWorktree();
        mkdirSync(join(tree, "scripts"), { recursive: true });
        writeFileSync(
          join(tree, "scripts", "bootstrap-worktree.mjs"),
          'console.log("bootstrap-worktree: pending");\n'
        );
        const payload = JSON.stringify({
          hook_event_name: "SessionStart",
          cwd: tree,
        });
        const result = await runProcess(
          "bash",
          [join(REPO_ROOT, ".claude", "hooks", "worktree-bootstrap-hint.sh")],
          {
            cwd: work,
            env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT },
            input: payload,
          }
        );
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("pnpm bootstrap:worktree");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it.each([
    ["completely empty stdin", ""],
    ["malformed JSON", "{not json"],
    ["a payload with no command", '{"tool_name":"Bash","tool_input":{}}'],
  ])(
    "leaves every repaired Bash hook a silent no-op given %s",
    async (_label, payload) => {
      await withBashSandbox(async ({ pnpmLog, run, gitFixtureAheadOfOrigin }) => {
        // Run inside the ahead-of-origin fixture so a hook that wrongly
        // proceeded without a command would have something to trip on.
        const work = gitFixtureAheadOfOrigin();
        const results = await Promise.all(
          REPAIRED_BASH_HOOKS.map((hookFile) => run(hookFile, payload, work))
        );
        for (let i = 0; i < REPAIRED_BASH_HOOKS.length; i += 1) {
          const hookFile = REPAIRED_BASH_HOOKS[i];
          const result = results[i];
          expect(result.status, `hook exited non-zero: ${hookFile}\n${result.stderr}`).toBe(0);
          expect(result.stderr, `hook was not silent: ${hookFile}`).toBe("");
        }
        expect(existsSync(pnpmLog), "typecheck ran without a command in the payload").toBe(false);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard warns (but does not block) an inert-hooks checkout before `git commit`",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureAheadOfOrigin }) => {
        // #5766: a fresh `git init` never configures core.hooksPath — exactly
        // the "pnpm install never ran" state. Claude Code (2.1.282) shows
        // NEITHER stdout nor stderr for a PreToolUse hook that exits 0, so a
        // plain stderr warning is invisible to the user — the warning must be
        // the PreToolUse JSON output contract on stdout instead: additionalContext
        // reaches the model, systemMessage reaches the user. The commit itself
        // must not be blocked (WARN, not BLOCK — see check-hooks-active.mjs's header).
        const work = gitFixtureAheadOfOrigin();
        const result = await run("pre-bash-guard.sh", bashPayloadFor("git commit -m more"), work);
        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
        const output = JSON.parse(result.stdout);
        expect(output.hookSpecificOutput.hookEventName).toBe("PreToolUse");
        expect(output.hookSpecificOutput.additionalContext).toContain("pnpm install");
        expect(output.systemMessage).toContain("pnpm install");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard stays silent (no stdout, no stderr) before `git push` once hooks are active",
    async () => {
      await withBashSandbox(async ({ run, gitFixtureAheadOfOrigin }) => {
        const work = gitFixtureAheadOfOrigin();
        mkdirSync(join(work, ".husky", "_"), { recursive: true });
        writeFileSync(join(work, ".husky", "_", "pre-commit"), "#!/bin/sh\n");
        git(work, "config", "core.hooksPath", ".husky/_");
        const result = await run("pre-bash-guard.sh", bashPayloadFor("git push origin HEAD"), work);
        expect(result.stdout).toBe("");
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );

  // #8519: Check 1's Node-drift warning went to stderr with exit 0, which a
  // PreToolUse hook shows to no one. It must use the same JSON contract as
  // Check 3, and when both fire on one command the hook may print only ONE
  // JSON object, so the two messages are merged into it.
  it(
    "pre-bash-guard reports Node drift before regen as PreToolUse JSON, not stderr",
    async () => {
      await withBashSandbox(async ({ run, mismatchedNvmrc }) => {
        mismatchedNvmrc();
        const result = await run("pre-bash-guard.sh", bashPayloadFor("pnpm regen"));
        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
        const output = JSON.parse(result.stdout);
        expect(output.hookSpecificOutput.hookEventName).toBe("PreToolUse");
        expect(output.hookSpecificOutput.additionalContext).toContain("nvm use");
        expect(output.systemMessage).toContain("nvm use");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard merges Node drift and inert hooks into one JSON object",
    async () => {
      await withBashSandbox(async ({ run, mismatchedNvmrc, gitFixtureAheadOfOrigin }) => {
        mismatchedNvmrc();
        const work = gitFixtureAheadOfOrigin();
        const result = await run(
          "pre-bash-guard.sh",
          bashPayloadFor("pnpm regen && git commit -m more"),
          work
        );
        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
        const lines = result.stdout.trim().split("\n");
        expect(lines).toHaveLength(1);
        const output = JSON.parse(lines[0]);
        expect(output.hookSpecificOutput.additionalContext).toContain("nvm use");
        expect(output.hookSpecificOutput.additionalContext).toContain("pnpm install");
        expect(output.systemMessage).toContain("nvm use");
        expect(output.systemMessage).toContain("pnpm install");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "pre-bash-guard stays silent before regen when Node matches .nvmrc",
    async () => {
      await withBashSandbox(async ({ sandbox, run }) => {
        writeFileSync(join(sandbox, ".nvmrc"), `${process.versions.node.split(".")[0]}\n`);
        const result = await run("pre-bash-guard.sh", bashPayloadFor("pnpm regen"));
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toBe("");
      });
    },
    SEAM_TIMEOUT_MS
  );
});

describe("no hook reads the fictional Bash-tool env vars", () => {
  const HOOKS_DIR = join(REPO_ROOT, ".claude", "hooks");
  const hookFiles = readdirSync(HOOKS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  const filesContaining = (needles) =>
    hookFiles.filter((name) => {
      const text = readFileSync(join(HOOKS_DIR, name), "utf8");
      return needles.some((needle) => text.includes(needle));
    });

  it("references no CLAUDE_BASH_COMMAND anywhere under .claude/hooks/", () => {
    expect(filesContaining(["CLAUDE_BASH_COMMAND"])).toEqual([]);
  });

  it("references no CLAUDE_TOOL_INPUT/CLAUDE_TOOL_OUTPUT anywhere under .claude/hooks/", () => {
    expect(filesContaining(["CLAUDE_TOOL_INPUT", "CLAUDE_TOOL_OUTPUT"])).toEqual([]);
  });
});

/**
 * The three PostToolUse path hooks resolve a repo root of their own, because
 * each one has to `cd` somewhere before it can run a repo-relative command
 * (`node scripts/regen-manifest.mjs`, `node scripts/changeset-hook.mjs`) and
 * before it can strip `file_path` down to the repo-root-relative form those
 * callees expect.
 *
 * They used to resolve it from `$CLAUDE_PROJECT_DIR`, which — as measured
 * 2026-10-15 and recorded in `.claude/rules/gotchas.md` — is the MAIN checkout
 * even for a worktree-isolated subagent. For an edit inside a linked worktree
 * that was wrong twice over: the regen ran against the main checkout (so the
 * worktree's own generated artifacts stayed stale and its PR shipped them that
 * way, failing CI's Integrity/Build check), and the `rel_path` strip no-opped
 * (the main checkout's prefix does not match a worktree path), so the callee
 * got an absolute path where it expected a repo-root-relative one.
 *
 * The edited file's own tree is the tree the edit happened in, so that is what
 * these hooks resolve now — `$CLAUDE_PROJECT_DIR` stays only as the fallback.
 *
 * `scripts/regen-manifest.mjs` and `scripts/changeset-hook.mjs` are stubbed
 * per-tree here, each printing a marker naming the tree it was loaded from.
 * That keeps these tests about the one thing the hooks own — which tree they
 * act on — and leaves the real manifest and the real changeset rule to their
 * own unit tests.
 */
describe.concurrent("hook seam: path hooks act on the tree the edited file lives in", () => {
  let pathTpl;

  const git = (cwd, ...args) =>
    spawnSync(
      "git",
      [
        "-c",
        "user.email=hook-test@example.com",
        "-c",
        "user.name=hook-test",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd, encoding: "utf8" }
    );

  beforeAll(() => {
    pathTpl = realpathSync(mkdtempSync(join(tmpdir(), "hook-tree-tpl-")));
    const work = join(pathTpl, "work");
    const tree = join(pathTpl, "linked");
    git(pathTpl, "init", "-q", "-b", "main", work);
    mkdirSync(join(work, "packages", "rialto", "src"), { recursive: true });
    writeFileSync(join(work, "packages", "rialto", "package.json"), "{}\n");
    // Tracked, so the directory actually exists in the linked worktree — git
    // does not carry empty directories, and without this the src-path hooks
    // would fall back to the project dir for a fixture reason, not a real one.
    writeFileSync(join(work, "packages", "rialto", "src", "index.ts"), "export const x = 1;\n");
    git(work, "add", "-A");
    git(work, "commit", "-qm", "init");
    git(work, "worktree", "add", "-q", "-b", "feature", tree, "main");

    for (const [label, dir] of [
      ["work", work],
      ["linked", tree],
    ]) {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      // Echoes the tree it was loaded from AND the path it was handed, so one
      // stub covers both halves of the bug (wrong tree, unstripped path).
      writeFileSync(
        join(dir, "scripts", "regen-manifest.mjs"),
        `console.log(JSON.stringify([{ id: "f", label: "f", command: "pnpm regen-from-${label} " + process.argv[3], outputs: ["artifact.txt"] }]));\n`
      );
      writeFileSync(
        join(dir, "scripts", "changeset-hook.mjs"),
        `console.log("advisory-from-${label} " + process.argv[2]);\n`
      );
    }
  }, 120_000);

  afterAll(() => {
    rmSync(pathTpl, { recursive: true, force: true });
  });

  async function withPathSandbox(fn) {
    // realpath: these tests compare a git-derived path (`rev-parse
    // --show-toplevel` always reports a realpath) against fixture paths built
    // from tmpdir(), and on macOS tmpdir() is a symlink (/var -> /private/var).
    // Without this the assertions below fail there for a reason unrelated to
    // the hooks.
    const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "hook-tree-root-")));
    const pnpmLog = join(sandbox, "pnpm-calls.log");

    symlinkSync(join(REPO_ROOT, ".claude"), join(sandbox, ".claude"));

    const bin = join(sandbox, "bin");
    mkdirSync(bin);
    // Logs the regen command and the directory it ran in.
    const stub = join(bin, "pnpm");
    writeFileSync(
      stub,
      `#!/usr/bin/env bash\nprintf '%s @ %s\\n' "$*" "$PWD" >> ${JSON.stringify(pnpmLog)}\nexit 0\n`
    );
    chmodSync(stub, 0o755);

    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };

    /**
     * A main checkout plus a LINKED WORKTREE on its own branch — the shape every
     * `isolation: "worktree"` subagent runs in. Both trees carry their own
     * stubbed `scripts/`, so which tree a hook used is directly observable.
     */
    function fixtureWithWorktree() {
      cpSync(join(pathTpl, "work"), join(sandbox, "work"), { recursive: true });
      cpSync(join(pathTpl, "linked"), join(sandbox, "linked"), { recursive: true });
      const work = join(sandbox, "work");
      const tree = join(sandbox, "linked");
      for (const ptr of [join(tree, ".git"), join(work, ".git", "worktrees", "linked", "gitdir")]) {
        writeFileSync(ptr, readFileSync(ptr, "utf8").replaceAll(pathTpl, sandbox));
      }
      return { work, tree };
    }

    /** Runs one hook the way `.claude/settings.json` does: path as $1. */
    const runHook = (hookFile, filePath, projectDir) =>
      runProcess("bash", [join(sandbox, ".claude", "hooks", hookFile), filePath], {
        cwd: projectDir,
        env: { ...env, CLAUDE_PROJECT_DIR: projectDir },
      });

    try {
      return await fn({ sandbox, pnpmLog, fixtureWithWorktree, runHook });
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }

  it(
    "regen-dep-graph regenerates in the worktree that was edited, not the main checkout",
    async () => {
      await withPathSandbox(async ({ pnpmLog, fixtureWithWorktree, runHook }) => {
        const { work, tree } = fixtureWithWorktree();
        const result = await runHook(
          "regen-dep-graph.sh",
          join(tree, "packages", "rialto", "package.json"),
          work
        );

        expect(result.status).toBe(0);
        const log = readFileSync(pnpmLog, "utf8");
        expect(log, "regen ran against the main checkout's manifest").toContain(
          "regen-from-linked"
        );
        expect(log, "regen ran in the main checkout").toContain(`@ ${tree}`);
        expect(log).not.toContain("regen-from-work");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "regen-dep-graph hands the manifest a repo-root-relative path, not an absolute one",
    async () => {
      await withPathSandbox(async ({ pnpmLog, fixtureWithWorktree, runHook }) => {
        // The manifest's `changedBy` matchers are written against repo-root-
        // relative paths; an unstripped absolute path is what made this silent.
        const { work, tree } = fixtureWithWorktree();
        await runHook("regen-dep-graph.sh", join(tree, "packages", "rialto", "package.json"), work);

        const log = readFileSync(pnpmLog, "utf8");
        const [args] = log.split(" @ ");
        expect(args).toContain("packages/rialto/package.json");
        expect(args, "manifest was handed an absolute path").not.toContain(tree);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "check-changeset consults the worktree's changeset rule, not the main checkout's",
    async () => {
      await withPathSandbox(async ({ fixtureWithWorktree, runHook }) => {
        const { work, tree } = fixtureWithWorktree();
        const result = await runHook(
          "check-changeset.sh",
          join(tree, "packages", "rialto", "src", "index.ts"),
          work
        );

        expect(result.status).toBe(0);
        // #8519: the advisory is PostToolUse JSON on stdout, not stderr.
        expect(result.stdout, "advisory came from the main checkout").toContain(
          "advisory-from-linked"
        );
        expect(result.stdout).not.toContain("advisory-from-work");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "still resolves the ordinary main-checkout edit (no worktree involved)",
    async () => {
      await withPathSandbox(async ({ pnpmLog, fixtureWithWorktree, runHook }) => {
        // The fix must not regress the common case: an edit in the main checkout
        // resolves to that same checkout.
        const { work } = fixtureWithWorktree();
        const result = await runHook(
          "regen-dep-graph.sh",
          join(work, "packages", "rialto", "package.json"),
          work
        );

        expect(result.status).toBe(0);
        const log = readFileSync(pnpmLog, "utf8");
        expect(log).toContain("regen-from-work");
        expect(log).toContain(`@ ${work}`);
        expect(log).toContain("packages/rialto/package.json");
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "regen-dep-graph.sh hands the manifest a repo-root-relative path when the edit reaches the tree through a symlink",
    async () => {
      await withPathSandbox(async ({ sandbox, pnpmLog, fixtureWithWorktree, runHook }) => {
        // `rev-parse --show-toplevel` reports a realpath; a payload path spelled
        // through a symlink must still strip down to the repo-root-relative form,
        // or the manifest matches nothing and the hook silently no-ops.
        const { work } = fixtureWithWorktree();
        const link = join(sandbox, "via-link");
        symlinkSync(work, link);
        const file = join(link, "packages", "rialto", "package.json");

        const result = await runHook("regen-dep-graph.sh", file, work);

        expect(result.status).toBe(0);
        const [args] = readFileSync(pnpmLog, "utf8").split(" @ ");
        expect(args, "manifest was handed a path through the symlink").not.toContain(link);
        expect(args).toMatch(/ packages\/rialto\/package\.json\n?$/);
      });
    },
    SEAM_TIMEOUT_MS
  );

  it(
    "falls back to the project dir when the path names no git tree",
    async () => {
      await withPathSandbox(async ({ sandbox, fixtureWithWorktree, runHook }) => {
        // Fail-safe: a path outside any repo must leave the hooks silent no-ops
        // rather than erroring or acting on an unrelated tree.
        const { work } = fixtureWithWorktree();
        const outside = join(sandbox, "outside", "package.json");
        mkdirSync(join(sandbox, "outside"), { recursive: true });
        writeFileSync(outside, "{}\n");

        const result = await runHook("regen-dep-graph.sh", outside, work);
        expect(result.status).toBe(0);
      });
    },
    SEAM_TIMEOUT_MS
  );
});

describe.concurrent("hook seam: the strict path guard fails closed on an unusable payload", () => {
  const guard = () => commandContaining("BLOCK: Do not edit .env files");
  const HELPER = join(REPO_ROOT, ".claude", "hooks", "hook-input.mjs");
  const runStrict = (input) => runProcess("node", [HELPER, "--strict"], { input });

  it.each([
    ["malformed JSON", "{not json"],
    ["truncated JSON", '{"tool_name":"Edit","tool_input":{"file_path":'],
    ["empty stdin", ""],
  ])("--strict exits 2 with a typed BLOCK on %s", async (_label, input) => {
    const res = await runStrict(input);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/^BLOCK: /);
  });

  it("--strict exits 0 and prints nothing for a valid payload missing tool_input", async () => {
    const res = await runStrict(JSON.stringify({ tool_name: "Edit" }));
    expect(res.status).toBe(0);
    expect(res.stdout).toBe("");
  });

  it("the settings.json path guard blocks (exit 2) on malformed and empty stdin", async () => {
    const results = await Promise.all(
      ["{not json", ""].map((input) =>
        runProcess("bash", ["-c", guard()], {
          cwd: REPO_ROOT,
          env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT },
          input,
        })
      )
    );
    for (const res of results) {
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("BLOCK:");
    }
  });

  it("--nul prints multiple NUL-delimited fields in one invocation, preserving newlines", async () => {
    const payload = JSON.stringify({
      tool_name: "Bash",
      cwd: "/tmp/worktree",
      tool_input: { command: "echo hi\ngit push origin HEAD" },
    });
    const res = await runProcess("node", [HELPER, "--nul", "command", "cwd", "missing"], {
      input: payload,
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toBe("echo hi\ngit push origin HEAD\0/tmp/worktree\0\0");
  });
});
