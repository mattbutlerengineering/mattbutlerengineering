// The guard against real repositories: it reads git, not the agent's tool calls.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertNoProtectedChanges } from "../protected-files.js";
import { forgetWorktree } from "../worktree-guard.js";
import { createWorktree, pushBranch } from "../worktree-manager.js";

const MIGRATION = "prisma/migrations/1_init/migration.sql";

// Each case spawns many git processes; a loaded machine needs the headroom.
describe("protected files with real git", { timeout: 180_000 }, () => {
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

  /** For a change main's worktree guard refuses first: tests this check alone. */
  const unguarded = async (options?: Parameters<typeof createWorktree>[3]) => {
    const worktree = await createWorktree(repo, "main", "task", options);
    forgetWorktree(worktree.path);
    return worktree;
  };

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

  it("refuses an orphan branch's .env when log.showRoot is off", async () => {
    const { path, branchName, baseSha } = await unguarded();
    git(path, "config", "log.showRoot", "false");
    git(path, "checkout", "--orphan", `${branchName}-orphan`);
    git(path, "rm", "-rf", "--quiet", ".");
    write(path, ".env", "TOKEN=x");
    write(path, "src/orphan.ts");
    commit(path, "orphan env");
    git(path, "checkout", branchName);
    git(path, "merge", "--no-commit", "--allow-unrelated-histories", `${branchName}-orphan`);
    git(path, "rm", "-f", ".env");
    git(path, "commit", "-m", "merge without env");

    await expect(assertNoProtectedChanges(path, branchName, baseSha)).rejects.toThrow(
      ".env (rule: env-file)"
    );
  });

  it("lists every path when the agent narrows diffs to a subdirectory", async () => {
    const worktree = await unguarded({ mode: "lightweight" });
    const { path, branchName, baseSha } = worktree;
    write(path, ".env", "TOKEN=x");
    write(path, MIGRATION, "drop table a;");
    commit(path, "env");
    git(path, "config", "diff.relative", "true");
    git(path, "config", "core.worktree", dirname(path));

    const check = assertNoProtectedChanges(path, branchName, baseSha);

    await expect(check).rejects.toThrow(".env (rule: env-file)");
    await expect(check).rejects.toThrow(`${MIGRATION} (rule: existing-migration)`);
  });

  describe("when the session takes in a newer main", () => {
    const UPSTREAM_MIGRATION = "prisma/migrations/2_upstream/migration.sql";
    let other: string;

    beforeEach(() => {
      git(repo, "push", "origin", "main");
      other = join(root, "other");
      git(root, "clone", "-b", "main", remote, other);
    }, 60_000);

    /** Someone else lands protected changes on the remote main. */
    const advanceMain = (): void => {
      write(other, ".claude/notes.md", "{}");
      write(other, "pnpm-lock.yaml", "lock");
      write(other, UPSTREAM_MIGRATION, "create table b();");
      commit(other, "upstream");
      git(other, "push", "origin", "main");
    };

    /** A session with one commit of its own that then merges the newer main. */
    const mergedSession = async () => {
      const worktree = await session();
      write(worktree.path, "src/own.ts");
      commit(worktree.path, "own work");
      advanceMain();
      git(worktree.path, "fetch", "origin", "main");
      git(worktree.path, "merge", "--no-ff", "-m", "merge main", "FETCH_HEAD");
      return worktree;
    };

    const check = (worktree: Awaited<ReturnType<typeof session>>) =>
      assertNoProtectedChanges(
        worktree.path,
        worktree.branchName,
        worktree.baseSha,
        worktree.upstream
      );

    const editMigration = (path: string): void => {
      write(path, UPSTREAM_MIGRATION, "drop table b;");
      commit(path, "edit upstream migration");
    };

    const addClaudeConfig = (path: string): string => {
      write(path, ".claude/hooks.json", "{}");
      commit(path, "claude");
      return git(path, "rev-parse", "HEAD");
    };

    it("records where main lives before the agent runs", async () => {
      const worktree = await session();

      expect(worktree.upstream).toEqual({ url: remote, branch: "main" });
    });

    it("pushes a branch that merged protected changes from main", async () => {
      const worktree = await mergedSession();

      await pushBranch(worktree.path, worktree.branchName, worktree.baseSha, worktree.upstream);

      expect(git(remote, "rev-parse", worktree.branchName)).toBe(
        git(worktree.path, "rev-parse", "HEAD")
      );
    });

    it("passes when main moved again after the merge", async () => {
      const worktree = await mergedSession();
      write(other, "src/later.ts");
      commit(other, "later");
      git(other, "push", "origin", "main");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("passes a lightweight clone that only fast-forwarded to main", async () => {
      const worktree = await createWorktree(repo, "main", "task", { mode: "lightweight" });
      advanceMain();
      git(worktree.path, "fetch", remote, "main");
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("refuses an edit to a migration that arrived from main", async () => {
      const worktree = await mergedSession();
      editMigration(worktree.path);

      await expect(check(worktree)).rejects.toThrow(
        `${UPSTREAM_MIGRATION} (rule: existing-migration)`
      );
    });

    it("refuses a merged-in migration edit squashed into one commit", async () => {
      const worktree = await mergedSession();
      write(worktree.path, UPSTREAM_MIGRATION, "drop table b;");
      git(worktree.path, "reset", "--soft", worktree.baseSha);
      commit(worktree.path, "squashed");

      await expect(check(worktree)).rejects.toThrow(
        `${UPSTREAM_MIGRATION} (rule: existing-migration)`
      );
    });

    it("refuses a merge that throws away what main changed", async () => {
      const worktree = await session();
      write(other, MIGRATION, "create table a(id int);");
      commit(other, "upstream change");
      git(other, "push", "origin", "main");
      git(worktree.path, "fetch", "origin", "main");
      git(worktree.path, "merge", "--no-ff", "-s", "ours", "-m", "ours", "FETCH_HEAD");

      await expect(check(worktree)).rejects.toThrow(`${MIGRATION} (rule: existing-migration)`);
    });

    it("refuses a protected file the agent added inside the merge of main", async () => {
      const worktree = await session();
      advanceMain();
      git(worktree.path, "fetch", "origin", "main");
      git(worktree.path, "merge", "--no-ff", "--no-commit", "FETCH_HEAD");
      write(worktree.path, ".env", "TOKEN=x");
      commit(worktree.path, "merge main");

      await expect(check(worktree)).rejects.toThrow(".env (rule: env-file)");
    });

    it("is not fooled by the agent moving the remote-tracking ref", async () => {
      const worktree = await session();
      const bad = addClaudeConfig(worktree.path);
      git(worktree.path, "update-ref", "refs/remotes/origin/main", bad);

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });

    it("is not fooled by the agent re-pointing origin at its own repository", async () => {
      const worktree = await unguarded();
      addClaudeConfig(worktree.path);
      const fake = join(root, "fake.git");
      git(root, "init", "--bare", fake);
      git(worktree.path, "push", fake, "HEAD:refs/heads/main");
      git(worktree.path, "remote", "set-url", "origin", fake);

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });

    it("is not fooled by a url rewrite in the repository config", async () => {
      const worktree = await unguarded();
      addClaudeConfig(worktree.path);
      const fake = join(root, "fake.git");
      git(root, "init", "--bare", fake);
      git(worktree.path, "push", fake, "HEAD:refs/heads/main");
      git(worktree.path, "config", `url.${fake}.insteadOf`, remote);

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });

    it("is not fooled by a graft that puts the agent's commit under main", async () => {
      const worktree = await session();
      const bad = addClaudeConfig(worktree.path);
      const main = git(remote, "rev-parse", "main");
      const parentOfBad = git(worktree.path, "rev-parse", `${bad}^`);
      write(repo, ".git/info/grafts", `${main} ${bad}\n${bad} ${parentOfBad}\n`);

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });

    it("judges everything since the base when main cannot be reached", async () => {
      const worktree = await mergedSession();
      rmSync(remote, { recursive: true, force: true });

      await expect(check(worktree)).rejects.toThrow("claude-config");
      await expect(check(worktree)).rejects.toThrow("main could not be verified");
    });

    it("refuses a merged-in migration edit when main cannot be reached", async () => {
      const worktree = await session();
      write(other, UPSTREAM_MIGRATION, "create table b();");
      commit(other, "upstream");
      git(other, "push", "origin", "main");
      git(worktree.path, "fetch", "origin", "main");
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");
      editMigration(worktree.path);
      rmSync(remote, { recursive: true, force: true });

      await expect(check(worktree)).rejects.toThrow("existing-migration");
    });

    it("does not blame the session for unpushed commits already on its base", async () => {
      write(repo, ".claude/local.json", "{}");
      commit(repo, "local only");
      const worktree = await session();
      write(worktree.path, "src/own.ts");
      commit(worktree.path, "own work");

      await expect(check(worktree)).resolves.toBeUndefined();
    });
  });
});
