/**
 * The parent's own steps in a session worktree, run against real git in a temp
 * repo. `pnpm` and `gh` are shell shims on PATH; every secret here is fake.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import {
  createWorktree,
  commitChanges,
  hasChanges,
  pushBranch,
  resolveRepoIdentity,
  runVerification,
  cleanupWorktrees,
  removeWorktree,
} from "../worktree-manager.js";
import { runFeedbackLoop } from "../feedback-loop.js";
import type * as HardenedQuery from "../run-hardened-query.js";
import { runHardenedQuery } from "../run-hardened-query.js";
import { runSession } from "../session-runner.js";
import { createDefaultPhaseDeps } from "../phases/default-deps.js";
import { DEFAULT_SESSION_CONFIG } from "../types.js";

// Each case spawns dozens of real git processes.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

vi.mock("../run-hardened-query.js", async (importOriginal) => ({
  ...(await importOriginal<typeof HardenedQuery>()),
  runHardenedQuery: vi.fn(),
}));

let root: string;
let repo: string;
let marker: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function write(path: string, content: string, executable = false): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  if (executable) chmodSync(path, 0o755);
}

/** Shell that appends what it can see of the two fake secrets to the marker. */
function probe(label: string): string {
  return `#!/bin/sh\necho "${label} other=\${FAKE_PARENT_SECRET:-none} gh=\${GH_TOKEN:-none}" >> "${marker}"\n`;
}

const seen = (): string => (existsSync(marker) ? readFileSync(marker, "utf8") : "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "step-isolation-"));
  repo = join(root, "repo");
  marker = join(root, "seen.txt");

  const bin = join(root, "bin");
  write(join(bin, "pnpm"), `${probe("pnpm")}`, true);
  write(join(bin, "gh"), `${probe("gh")}echo '{"owner":{"login":"o"},"name":"r"}'\n`, true);
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"]}`);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("FAKE_PARENT_SECRET", "fake-value");
  vi.stubEnv("GH_TOKEN", "fake-gh-token");

  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  write(join(repo, ".gitignore"), ".agent-worktrees/\n");
  write(join(repo, "package.json"), `{"name":"x","lint-staged":{"*":"true"}}\n`);
  write(join(repo, ".githooks", "pre-commit"), probe("pre-commit"), true);
  write(join(repo, ".githooks", "pre-push"), probe("pre-push"), true);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "config", "core.hooksPath", ".githooks");
  git(root, "init", "-q", "--bare", "origin.git");
  git(repo, "remote", "add", "origin", join(root, "origin.git"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function stubIdentity(): void {
  // A lightweight clone does not inherit the source repo's local config.
  for (const role of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv(`GIT_${role}_NAME`, "Test");
    vi.stubEnv(`GIT_${role}_EMAIL`, "test@example.com");
  }
}

describe.each(["full", "lightweight"] as const)("parent steps in a %s worktree", (mode) => {
  const start = () => createWorktree(repo, "main", "task", { mode });

  beforeEach(stubIdentity);

  it("gives verification scripts no parent secrets", async () => {
    const { path } = await start();
    write(join(path, "a.txt"), "a");
    await commitChanges(path, "change");

    await runVerification(path);

    expect(seen()).toContain("pnpm other=none gh=none");
    expect(seen()).not.toContain("fake");
  });

  it("runs no git hooks on commit or push", async () => {
    const { path, branchName, baseSha } = await start();
    write(join(path, "a.txt"), "a");

    await commitChanges(path, "change");
    await pushBranch(path, branchName, baseSha);

    expect(seen()).toBe("");
  });

  it("gives gh the GitHub token and no other secret", async () => {
    const { path } = await start();

    await resolveRepoIdentity(path);

    expect(seen()).toContain("gh other=none gh=fake-gh-token");
  });

  it("allows the config bootstrap:worktree writes", async () => {
    const { path } = await start();
    git(path, "config", "extensions.worktreeConfig", "true");
    git(path, "config", "--worktree", "core.hooksPath", ".husky/_");

    await expect(hasChanges(path)).resolves.toBe(false);
  });

  it("refuses a repointed .git", async () => {
    const { path } = await start();
    rmSync(join(path, ".git"), { recursive: true, force: true });
    git(path, "init", "-q");

    await expect(hasChanges(path)).rejects.toThrow(/Refusing/);
  });
});

describe("refusals", () => {
  const start = () => createWorktree(repo, "main", "task");
  beforeEach(stubIdentity);

  it.each([
    ".githooks/pre-commit",
    ".husky/pre-push",
    "lint-staged.config.js",
    "lefthook.yml",
    ".pnpmfile.cjs",
    ".claude/settings.local.json",
    "packages/a/.claude/hooks/x.sh",
    ".mcp.json",
  ])("refuses a change to %s before running anything", async (file) => {
    const { path } = await start();
    write(join(path, file), "changed\n");

    await expect(runVerification(path)).rejects.toThrow(/Refusing.*hook/);
    await expect(commitChanges(path, "change")).rejects.toThrow(file);
    expect(seen()).toBe("");
  });

  it("refuses a hook change the agent already committed", async () => {
    const { path } = await start();
    write(join(path, ".husky", "pre-push"), "changed\n");
    git(path, "add", "-A");
    git(path, "commit", "-q", "--no-verify", "-m", "agent");

    await expect(hasChanges(path)).rejects.toThrow(/\.husky\/pre-push/);
  });

  it("refuses a hook change hidden with assume-unchanged", async () => {
    const { path } = await start();
    git(path, "update-index", "--assume-unchanged", ".githooks/pre-push");
    write(join(path, ".githooks", "pre-push"), "changed\n");

    await expect(hasChanges(path)).rejects.toThrow(/\.githooks\/pre-push/);
  });

  it("refuses a changed hook field in package.json", async () => {
    const { path } = await start();
    write(join(path, "package.json"), `{"name":"x","lint-staged":{"*":"sh run.sh"}}\n`);

    await expect(hasChanges(path)).rejects.toThrow(/package\.json/);
  });

  it("allows an ordinary package.json change", async () => {
    const { path } = await start();
    write(join(path, "package.json"), `{"name":"y","lint-staged":{"*":"true"}}\n`);

    await expect(commitChanges(path, "change")).resolves.toMatch(/^[0-9a-f]{40}$/);
  });

  it.each([
    ["core.hooksPath", "elsewhere"],
    ["filter.x.clean", "sh run.sh"],
    ["core.sshCommand", "sh run.sh"],
    ["remote.origin.url", "https://example.invalid/r.git"],
  ])("refuses a changed git config key %s", async (key, value) => {
    const { path } = await start();
    git(path, "config", key, value);

    await expect(hasChanges(path)).rejects.toThrow(/Refusing.*git config/);
  });
});

describe("a refused worktree", () => {
  beforeEach(stubIdentity);

  /** A createPr session whose "agent" leaves uncommitted work and a hook change. */
  async function refusedSession(queryError?: string) {
    let worktree = "";
    const result = await runSession(
      {
        ...DEFAULT_SESSION_CONFIG,
        taskDescription: "task",
        repoPath: repo,
        baseBranch: "main",
        createPr: true,
        sourceFiles: [],
      },
      undefined,
      {
        ...createDefaultPhaseDeps(),
        queryRunner: {
          runHardenedQuery: async ({ cwd }) => {
            worktree = cwd;
            write(join(cwd, "work.txt"), "unsaved");
            write(join(cwd, ".husky", "pre-push"), "changed\n");
            return {
              resultMessage: null,
              stuckReason: null,
              rawTurnMetrics: [],
              rawToolCallMetrics: [],
              contextMetrics: null,
              errorMessage: queryError ?? null,
            };
          },
        },
      }
    );
    return { result, worktree };
  }

  // A failed query reaches the refusal only through the partial-work push,
  // which swallows errors.
  it.each([undefined, "query failed"])(
    "is kept and named in the result (query error: %s)",
    async (queryError) => {
      const { result, worktree } = await refusedSession(queryError);

      expect(readFileSync(join(worktree, "work.txt"), "utf8")).toBe("unsaved");
      expect(result.status).toBe("failed");
      expect(result.worktreePath).toBe(worktree);
      expect(result.errors.join("\n")).toContain(`Refusing to run parent steps in "${worktree}"`);
    }
  );

  it("survives a later removal or cleanup", async () => {
    const { worktree } = await refusedSession();

    await removeWorktree(repo, worktree);
    await cleanupWorktrees(repo);

    expect(existsSync(join(worktree, "work.txt"))).toBe(true);
  });

  it("is also refused and kept when the check itself cannot run", async () => {
    const { path } = await createWorktree(repo, "main", "task");
    rmSync(join(path, ".git"));
    write(join(path, ".git"), "gitdir: /nowhere\n");

    await expect(hasChanges(path)).rejects.toThrow(
      /Refusing[\s\S]*kept[\s\S]*read its files only and do not run git/
    );
    await removeWorktree(repo, path);

    expect(existsSync(path)).toBe(true);
  });
});

describe("nested repositories", () => {
  beforeEach(stubIdentity);

  const start = () => createWorktree(repo, "main", "task");

  /** A repo at `dir` whose own config runs a command whenever git re-reads a file. */
  function nestRepository(dir: string): void {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    write(join(dir, "data.txt"), "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "nested");
    write(join(root, "filter.sh"), `#!/bin/sh\necho filter >> "${marker}"\ncat\n`, true);
    git(dir, "config", "filter.probe.clean", join(root, "filter.sh"));
    write(join(dir, ".git", "info", "attributes"), "* filter=probe\n");
    // Same size and a different mtime, so git must run the filter to compare.
    write(join(dir, "data.txt"), "two\n");
    utimesSync(join(dir, "data.txt"), new Date(0), new Date(0));
  }

  it.each(["nested", "a/b/nested", "node_modules/pkg"])(
    "refuses one at %s before git enters it",
    async (at) => {
      const { path } = await start();
      nestRepository(join(path, at));

      const error = await commitChanges(path, "change").catch((e: unknown) => String(e));

      expect(seen()).toBe("");
      expect(error).toMatch(/Refusing[\s\S]*nested git repository/);
    }
  );

  it("refuses a .git file", async () => {
    const { path } = await start();
    write(join(path, "sub", ".git"), "gitdir: /nowhere\n");

    await expect(hasChanges(path)).rejects.toThrow(/nested git repository: sub\/\.git/);
  });

  it.each([false, true])("refuses a new gitlink (committed: %s)", async (committed) => {
    const { path } = await start();
    const sha = git(path, "rev-parse", "HEAD");
    git(path, "update-index", "--add", "--cacheinfo", `160000,${sha},link`);
    if (committed) git(path, "commit", "-q", "--no-verify", "-m", "agent");

    await expect(hasChanges(path)).rejects.toThrow(/gitlink: link/);
  });

  it("allows one inside an ignored node_modules that git never enters", async () => {
    write(join(repo, ".gitignore"), ".agent-worktrees/\nnode_modules/\n");
    git(repo, "-c", "core.hooksPath=/dev/null", "commit", "-qam", "ignore");
    const { path } = await start();
    nestRepository(join(path, "node_modules", "pkg"));

    await expect(commitChanges(path, "change")).resolves.toBe("");
    expect(seen()).toBe("");
  });

  it("refuses one in an ignored node_modules that holds tracked files", async () => {
    write(join(repo, ".gitignore"), ".agent-worktrees/\nnode_modules/\n");
    git(repo, "-c", "core.hooksPath=/dev/null", "commit", "-qam", "ignore");
    const { path } = await start();
    nestRepository(join(path, "node_modules", "pkg"));
    write(join(path, "node_modules", "kept.js"), "x\n");
    git(path, "add", "-f", "node_modules/kept.js");

    await expect(hasChanges(path)).rejects.toThrow(/nested git repository/);
  });
});

it("refuses a config value repeated to change which one wins", async () => {
  git(repo, "config", "test.order", "first");
  git(repo, "config", "--add", "test.order", "second");
  const { path } = await createWorktree(repo, "main", "task");
  git(path, "config", "--add", "test.order", "first");

  await expect(hasChanges(path)).rejects.toThrow(/git config/);
});

it("checks the worktree directly before a feedback fix session", async () => {
  stubIdentity();
  const { path, branchName, baseSha } = await createWorktree(repo, "main", "task");
  write(join(path, ".husky", "pre-push"), "changed\n");

  const loop = runFeedbackLoop(
    {
      prNumber: 1,
      branchName,
      baseSha,
      repoPath: path,
      model: "m",
      maxRetries: 1,
      pollIntervalMs: 0,
      pollTimeoutMs: 0,
      maxBudgetUsd: 1,
      allowedTools: [],
    },
    {
      worktreeManager: {
        resolveRepoIdentity: async () => ({ owner: "o", repo: "r" }),
        commitAndPush: async () => {},
      },
      feedbackPoller: {
        fetchReviewThreads: async () => ({
          reviewDecision: "CHANGES_REQUESTED",
          threads: [
            {
              id: "t1",
              isResolved: false,
              comments: {
                nodes: [{ author: { login: "r" }, body: "fix", path: "a", line: 1 }],
              },
            },
          ],
        }),
        fetchChecks: async () => [],
        fetchFailedRunId: async () => null,
        fetchRunLogs: async () => "",
        getRepoOwner: async () => ({ owner: "o", repo: "r" }),
      },
    }
  );

  await expect(loop).rejects.toThrow(/Refusing/);
  expect(runHardenedQuery).not.toHaveBeenCalled();
});
