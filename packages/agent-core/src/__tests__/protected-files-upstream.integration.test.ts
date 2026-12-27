// A diverged base, and settings rewritten after the session starts, with real git.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertNoProtectedChanges } from "../protected-files.js";
import { createWorktree } from "../worktree-manager.js";

const MIGRATION = "prisma/migrations/1_init/migration.sql";

type Worktree = Awaited<ReturnType<typeof createWorktree>>;

// Each case spawns many git processes; a loaded machine needs the headroom.
describe("protected files against a trusted main", { timeout: 60_000 }, () => {
  let root: string;
  let repo: string;
  let remote: string;
  let other: string;
  let globalConfig: string;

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
    root = mkdtempSync(join(tmpdir(), "protected-upstream-"));
    globalConfig = join(root, "gitconfig");
    writeFileSync(globalConfig, "");
    vi.stubEnv("GIT_CONFIG_GLOBAL", globalConfig);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const role of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${role}_NAME`, "Test");
      vi.stubEnv(`GIT_${role}_EMAIL`, "test@example.com");
    }

    remote = join(root, "remote.git");
    repo = join(root, "repo");
    other = join(root, "other");
    git(root, "init", "--bare", "-b", "main", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "remote", "add", "origin", remote);
    write(repo, MIGRATION, "create table a();");
    write(repo, "src/shared.ts", "shared");
    commit(repo, "initial");
    git(repo, "push", "origin", "main");
    git(root, "clone", "-b", "main", remote, other);
  }, 60_000);

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const check = (worktree: Worktree) =>
    assertNoProtectedChanges(
      worktree.path,
      worktree.branchName,
      worktree.baseSha,
      worktree.upstream
    );

  const landOnMain = (files: Readonly<Record<string, string>>): void => {
    Object.entries(files).forEach(([file, content]) => write(other, file, content));
    commit(other, "upstream");
    git(other, "push", "origin", "main");
  };

  const fetchMain = (worktree: Worktree): void => {
    git(worktree.path, "fetch", remote, "main");
  };

  describe("when local main has an unpushed commit", () => {
    /** A session on an unpushed commit that changes `file`. */
    const divergedSession = async (file = "src/local.ts") => {
      write(repo, file, "local");
      commit(repo, "unpushed");
      return createWorktree(repo, "main", "task");
    };

    const mergeMain = (worktree: Worktree): void => {
      fetchMain(worktree);
      git(worktree.path, "merge", "--no-ff", "-m", "merge main", "FETCH_HEAD");
    };

    it("does not charge the session for what it merged from main", async () => {
      const worktree = await divergedSession();
      landOnMain({ ".claude/settings.json": "{}", "pnpm-lock.yaml": "lock" });
      mergeMain(worktree);

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("does not let main's package.json excuse a session's lockfile change", async () => {
      const worktree = await divergedSession();
      landOnMain({ "package.json": "{}" });
      write(worktree.path, "pnpm-lock.yaml", "session");
      commit(worktree.path, "lockfile");
      mergeMain(worktree);

      await expect(check(worktree)).rejects.toThrow("lockfile-without-manifest");
    });

    it("still does not when the base and main conflict", async () => {
      const worktree = await divergedSession("src/shared.ts");
      landOnMain({ "package.json": "{}", "src/shared.ts": "upstream" });
      write(worktree.path, "pnpm-lock.yaml", "session");
      commit(worktree.path, "lockfile");
      fetchMain(worktree);
      git(worktree.path, "merge", "--no-ff", "-X", "theirs", "-m", "merge", "FETCH_HEAD");

      await expect(check(worktree)).rejects.toThrow("lockfile-without-manifest");
    });

    it("catches a merge that restores the base's version of a file main changed", async () => {
      const worktree = await divergedSession();
      landOnMain({ [MIGRATION]: "create table a(id int);" });
      fetchMain(worktree);
      git(worktree.path, "merge", "--no-ff", "--no-commit", "FETCH_HEAD");
      git(worktree.path, "checkout", worktree.baseSha, "--", MIGRATION);
      commit(worktree.path, "merge main");

      await expect(check(worktree)).rejects.toThrow(`${MIGRATION} (rule: existing-migration)`);
    });
  });

  describe("when settings change after the session starts", () => {
    /** The agent's own commit, published as `main` of a repository it controls. */
    const fakeMain = (worktree: Worktree): string => {
      write(worktree.path, ".claude/hooks.json", "{}");
      commit(worktree.path, "claude");
      const fake = join(root, "fake.git");
      git(root, "init", "--bare", fake);
      git(worktree.path, "push", fake, "HEAD:refs/heads/main");
      return fake;
    };

    it("is not fooled by a rewritten global git config", async () => {
      const worktree = await createWorktree(repo, "main", "task");
      const fake = fakeMain(worktree);
      writeFileSync(
        globalConfig,
        `[url "${fake}"]\n\tinsteadOf = ${remote}\n[url "${remote}"]\n\tpushInsteadOf = ${fake}\n`
      );

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });

    it("keeps using the global settings that were there before the session", async () => {
      writeFileSync(globalConfig, `[url "${root}/"]\n\tinsteadOf = alias:\n`);
      git(repo, "remote", "set-url", "origin", "alias:remote.git");
      const worktree = await createWorktree(repo, "main", "task");
      writeFileSync(globalConfig, "");
      landOnMain({ ".claude/settings.json": "{}" });
      fetchMain(worktree);
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("runs no command named by the repository config while fetching main", async () => {
      const worktree = await createWorktree(repo, "main", "task");
      write(worktree.path, "src/own.ts");
      commit(worktree.path, "own");
      landOnMain({ "src/new.ts": "new" });
      const marker = join(root, "ran");
      git(worktree.path, "config", "protocol.ext.allow", "always");
      git(worktree.path, "config", `url.ext::sh -c touch% ${marker}.insteadOf`, remote);
      git(worktree.path, "config", `remote.${remote}.uploadpack`, `touch ${marker}; false`);

      await check(worktree);

      expect(existsSync(marker)).toBe(false);
    });
  });
});
