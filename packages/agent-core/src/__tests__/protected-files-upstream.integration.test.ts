// A diverged base, and settings rewritten after the session starts, with real git.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertNoProtectedChanges } from "../protected-files.js";
import { createWorktree } from "../worktree-manager.js";
import { forgetWorktree } from "../worktree-guard.js";

const MIGRATION = "prisma/migrations/1_init/migration.sql";

type Worktree = Awaited<ReturnType<typeof createWorktree>>;

// Each case spawns many git processes; a loaded machine needs the headroom.
describe("protected files against a trusted main", { timeout: 180_000 }, () => {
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

  /** For a change main's worktree guard refuses first: tests this check alone. */
  const unguarded = async (options?: Parameters<typeof createWorktree>[3]) => {
    const worktree = await createWorktree(repo, "main", "task", options);
    forgetWorktree(worktree.path);
    return worktree;
  };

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
      landOnMain({ ".claude/notes.md": "{}", "pnpm-lock.yaml": "lock" });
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

  describe("when the base and main conflict", () => {
    /** Both sides changed `file`; main also changed protected files cleanly. */
    const conflictedSession = async (file: string) => {
      write(repo, file, "local");
      commit(repo, "unpushed");
      const worktree = await createWorktree(repo, "main", "task");
      landOnMain({ [file]: "upstream", ".env": "TOKEN=x", "pnpm-lock.yaml": "lock" });
      fetchMain(worktree);
      git(worktree.path, "merge", "--no-ff", "-X", "theirs", "-m", "merge", "FETCH_HEAD");
      return worktree;
    };

    it("does not charge the session for what main changed without conflict", async () => {
      const worktree = await conflictedSession("src/shared.ts");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("still judges a protected file that conflicted", async () => {
      const worktree = await conflictedSession(".claude/notes.md");

      await expect(check(worktree)).rejects.toThrow(".claude/notes.md (rule: claude-config)");
    });
  });

  describe("when a lockfile conflicts between the base and main", () => {
    const manifest = (first: string, last: string): string =>
      ["{", `"first": "${first}",`, '"a": 1,', '"b": 2,', '"c": 3,', `"last": "${last}"`, "}"].join(
        "\n"
      );

    /** Merges main into a diverged base and writes a new lockfile. */
    const regeneratedSession = async (
      local: Readonly<Record<string, string>>,
      upstream: Readonly<Record<string, string>>
    ) => {
      landOnMain({ "package.json": manifest("0", "0"), "pnpm-lock.yaml": "start" });
      git(repo, "pull", "-q", "origin", "main");
      Object.entries(local).forEach(([file, content]) => write(repo, file, content));
      commit(repo, "unpushed");
      const worktree = await createWorktree(repo, "main", "task");
      landOnMain(upstream);
      fetchMain(worktree);
      git(worktree.path, "merge", "--no-ff", "--no-commit", "-X", "ours", "FETCH_HEAD");
      write(worktree.path, "pnpm-lock.yaml", "regenerated");
      commit(worktree.path, "merge main");
      return worktree;
    };

    it("accepts a regenerated lockfile when both sides changed a manifest", async () => {
      const worktree = await regeneratedSession(
        { "package.json": manifest("local", "0"), "pnpm-lock.yaml": "local" },
        { "package.json": manifest("0", "upstream"), "pnpm-lock.yaml": "upstream" }
      );

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("still blocks it when one side changed no manifest", async () => {
      const worktree = await regeneratedSession(
        { "pnpm-lock.yaml": "local" },
        { "package.json": manifest("0", "upstream"), "pnpm-lock.yaml": "upstream" }
      );

      await expect(check(worktree)).rejects.toThrow("lockfile-without-manifest");
    });
  });

  describe.each(["relative", "absolute"])("with a %s include in the global config", (kind) => {
    /** `origin` is `alias:remote.git`, which only the included file explains. */
    const aliasedSession = async () => {
      const included = join(root, "included");
      writeFileSync(included, `[url "${root}/"]\n\tinsteadOf = alias:\n`);
      const path = kind === "relative" ? "included" : included;
      writeFileSync(globalConfig, `[include]\n\tpath = ${path}\n`);
      git(repo, "remote", "set-url", "origin", "alias:remote.git");
      return { included, worktree: await unguarded() };
    };

    it("can still ask for main", async () => {
      const { worktree } = await aliasedSession();
      landOnMain({ ".claude/notes.md": "{}" });
      fetchMain(worktree);
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("does not reread the included file after the session starts", async () => {
      const { included, worktree } = await aliasedSession();
      write(worktree.path, ".claude/hooks.json", "{}");
      commit(worktree.path, "claude");
      const fake = join(root, "fake", "remote.git");
      git(root, "init", "--bare", fake);
      git(worktree.path, "push", fake, "HEAD:refs/heads/main");
      writeFileSync(included, `[url "${root}/fake/"]\n\tinsteadOf = ${root}/\n`);

      await expect(check(worktree)).rejects.toThrow("claude-config");
    });
  });

  describe("the object store the fetch writes to", () => {
    it("is not garbage collected by the lookup", async () => {
      writeFileSync(
        globalConfig,
        "[gc]\n\tauto = 1\n\tautoPackLimit = 1\n\tautoDetach = false\n\tpruneExpire = now\n" +
          "[transfer]\n\tunpackLimit = 1\n"
      );
      // Two packs already there, so one more is past `autoPackLimit`.
      git(repo, "-c", "gc.auto=0", "repack", "-q");
      write(repo, "src/more.ts", "more");
      commit(repo, "more");
      git(repo, "-c", "gc.auto=0", "repack", "-q");
      const worktree = await unguarded();
      // Only the recorded settings keep them, so the test's own commands do not gc.
      writeFileSync(globalConfig, "");
      landOnMain({ "src/new.ts": "new" });
      write(worktree.path, "src/own.ts");
      commit(worktree.path, "own");
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
        cwd: repo,
        input: "not referenced",
        encoding: "utf8",
      }).trim();

      await check(worktree);

      expect(git(repo, "cat-file", "-t", blob)).toBe("blob");
    });

    it("works when the source repository is shallow", async () => {
      landOnMain({ "src/second.ts": "second" });
      const shallow = join(root, "shallow");
      git(root, "clone", "--depth", "1", "-b", "main", `file://${remote}`, shallow);
      const worktree = await createWorktree(shallow, "main", "task");
      landOnMain({ ".claude/notes.md": "{}" });
      git(worktree.path, "fetch", "origin", "main");
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");

      await expect(check(worktree)).resolves.toBeUndefined();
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
      const worktree = await unguarded();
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
      const worktree = await unguarded();
      writeFileSync(globalConfig, "");
      landOnMain({ ".claude/notes.md": "{}" });
      fetchMain(worktree);
      git(worktree.path, "merge", "--ff-only", "FETCH_HEAD");

      await expect(check(worktree)).resolves.toBeUndefined();
    });

    it("runs no command named by the repository config while fetching main", async () => {
      const worktree = await unguarded();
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

    it("runs no alternate-refs command while fetching main", async () => {
      const worktree = await unguarded();
      write(worktree.path, "src/own.ts");
      commit(worktree.path, "own");
      landOnMain({ "src/new.ts": "new" });
      const marker = join(root, "ran");
      write(repo, ".git/objects/info/alternates", `${join(other, ".git", "objects")}\n`);
      git(worktree.path, "config", "core.alternateRefsCommand", `touch ${marker}; true`);

      await check(worktree);

      expect(existsSync(marker)).toBe(false);
    });
  });
});
