// The guard against real repositories: it reads git, not the agent's tool calls.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertNoProtectedChanges } from "../protected-files.js";
import { createWorktree, pushBranch } from "../worktree-manager.js";

const MIGRATION = "prisma/migrations/1_init/migration.sql";

// Each case spawns many git processes; a loaded machine needs the headroom.
describe("protected files with real git", { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let remote: string;

  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  const write = (cwd: string, file: string, content = file): void => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), content);
  };

  const commit = (cwd: string, message: string): void => {
    git(cwd, "add", "-A", "-f");
    git(cwd, "commit", "-m", message);
  };

  beforeEach(() => {
    // A git hook exports these; they would point every command at the real repo.
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const role of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${role}_NAME`, "Test");
      vi.stubEnv(`GIT_${role}_EMAIL`, "test@example.com");
    }

    root = mkdtempSync(join(tmpdir(), "protected-files-"));
    remote = join(root, "remote.git");
    repo = join(root, "repo");
    git(root, "init", "--bare", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "remote", "add", "origin", remote);
    write(repo, MIGRATION, "create table a();");
    commit(repo, "initial");
  }, 60_000);

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const session = () => createWorktree(repo, "main", "task");

  it("records the base commit on the worktree", async () => {
    const worktree = await session();

    expect(worktree.baseSha).toBe(git(repo, "rev-parse", "main"));
  });

  it("pushes a branch that only adds a new migration", async () => {
    const { path, branchName, baseSha } = await session();
    write(path, "prisma/migrations/2_more/migration.sql");
    commit(path, "add migration");

    await pushBranch(path, branchName, baseSha);

    expect(git(remote, "rev-parse", branchName)).toBe(git(path, "rev-parse", "HEAD"));
  });

  it("refuses to push an edit to an existing migration", async () => {
    const { path, branchName, baseSha } = await session();
    write(path, MIGRATION, "drop table a;");
    commit(path, "edit migration");

    await expect(pushBranch(path, branchName, baseSha)).rejects.toThrow(
      `${MIGRATION} (rule: existing-migration)`
    );
    expect(git(remote, "for-each-ref")).toBe("");
  });

  it("refuses a renamed existing migration", async () => {
    const { path, branchName, baseSha } = await session();
    git(path, "mv", "prisma/migrations/1_init", "prisma/migrations/0_init");
    commit(path, "rename migration");

    await expect(assertNoProtectedChanges(path, branchName, baseSha)).rejects.toThrow(
      "existing-migration"
    );
  });

  it("refuses a file that a later commit removed again", async () => {
    const { path, branchName, baseSha } = await session();
    write(path, ".env", "TOKEN=x");
    commit(path, "add env");
    git(path, "rm", ".env");
    git(path, "commit", "-m", "remove env");

    await expect(assertNoProtectedChanges(path, branchName, baseSha)).rejects.toThrow(
      ".env (rule: env-file)"
    );
  });

  /** Merges a new side branch and lets `change` edit the merge commit itself. */
  const mergeWith = (path: string, side: string, change: () => void): void => {
    const current = git(path, "rev-parse", "--abbrev-ref", "HEAD");
    git(path, "checkout", "-b", side);
    write(path, `src/${side}.ts`);
    commit(path, side);
    git(path, "checkout", current);
    git(path, "merge", "--no-ff", "--no-commit", side);
    change();
    commit(path, `merge ${side}`);
  };

  it("refuses a file added in one merge commit and removed in another", async () => {
    const { path, branchName, baseSha } = await session();
    mergeWith(path, `${branchName}-one`, () => write(path, ".env", "TOKEN=x"));
    mergeWith(path, `${branchName}-two`, () => git(path, "rm", "-f", ".env"));
    expect(git(path, "diff", "--name-only", baseSha, "HEAD")).not.toContain(".env");

    await expect(pushBranch(path, branchName, baseSha)).rejects.toThrow(".env (rule: env-file)");
    expect(git(remote, "for-each-ref")).toBe("");
  });

  it("pushes merge commits that change nothing protected", async () => {
    const { path, branchName, baseSha } = await session();
    mergeWith(path, `${branchName}-one`, () => write(path, "src/in-merge.ts"));

    await pushBranch(path, branchName, baseSha);

    expect(git(remote, "rev-parse", branchName)).toBe(git(path, "rev-parse", "HEAD"));
  });

  it("checks the branch to be pushed even when another is checked out", async () => {
    const { path, branchName, baseSha } = await session();
    write(path, ".claude/settings.json", "{}");
    commit(path, "claude");
    git(path, "checkout", "--detach", baseSha);

    await expect(assertNoProtectedChanges(path, branchName, baseSha)).rejects.toThrow(
      "claude-config"
    );
  });

  it("is not fooled by the agent moving the base branch", async () => {
    const { path, branchName, baseSha } = await session();
    write(path, ".claude/settings.json", "{}");
    commit(path, "claude");
    git(path, "update-ref", "refs/heads/main", "HEAD");

    await expect(assertNoProtectedChanges(path, branchName, baseSha)).rejects.toThrow(
      // main's worktree guard (#14100-era) refuses a changed .claude/settings.json first.
      /claude-config|hook files or hook configuration changed/
    );
  });

  it("fails closed on a base that is not a commit id", async () => {
    const { path, branchName } = await session();

    await expect(assertNoProtectedChanges(path, branchName, "main")).rejects.toThrow(
      "Invalid baseSha"
    );
  });
});
