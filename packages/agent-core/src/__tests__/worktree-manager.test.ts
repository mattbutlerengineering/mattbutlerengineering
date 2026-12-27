import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock child_process and fs
vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
}));

vi.mock("node:fs", () => ({
  existsSync: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
  rm: vi.fn(),
}));

// Covered against real git in protected-files.integration.test.ts.
vi.mock("../protected-files.js", () => ({
  assertNoProtectedChanges: vi.fn(),
}));

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import {
  createWorktree,
  removeWorktree,
  cleanupWorktrees,
  commitChanges,
  commitAndPush,
  resolveRepoIdentity,
  hasChanges,
  validateGitRef,
  validatePath,
  syncLockfileIfNeeded,
  INSTALL_SENTINEL_FILENAME,
} from "../worktree-manager.js";

// Helper to set up promisified execFile mock
function setupExecFileMock(stdoutResponses: string[] = [""]) {
  let callIndex = 0;
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const callback = args[args.length - 1];
    const stdout = stdoutResponses[callIndex] ?? "";
    callIndex++;
    if (typeof callback === "function") {
      (callback as (err: null, result: { stdout: string }) => void)(null, {
        stdout,
      });
    }
    return {} as ReturnType<typeof execFile>;
  }) as typeof execFile);
}

// ── Input validation ─────────────────────────────────────────────────────────

describe("validateGitRef", () => {
  it("accepts valid branch names", () => {
    expect(() => validateGitRef("main", "branch")).not.toThrow();
    expect(() => validateGitRef("feature/foo-bar", "branch")).not.toThrow();
    expect(() => validateGitRef("agent/fix-login-abc123", "branch")).not.toThrow();
    expect(() => validateGitRef("v1.2.3", "tag")).not.toThrow();
    expect(() => validateGitRef("release_2024", "branch")).not.toThrow();
  });

  it("rejects refs starting with a dash (argument injection)", () => {
    expect(() => validateGitRef("--evil", "branch")).toThrow("Invalid branch");
    expect(() => validateGitRef("-n", "branch")).toThrow("Invalid branch");
  });

  it("rejects refs starting with a dot", () => {
    expect(() => validateGitRef(".hidden", "branch")).toThrow("Invalid branch");
  });

  it("rejects refs with shell metacharacters", () => {
    expect(() => validateGitRef("main;rm -rf /", "branch")).toThrow("Invalid branch");
    expect(() => validateGitRef("main$(whoami)", "branch")).toThrow("Invalid branch");
    expect(() => validateGitRef("main`id`", "branch")).toThrow("Invalid branch");
    expect(() => validateGitRef("a|b", "branch")).toThrow("Invalid branch");
    expect(() => validateGitRef("a&b", "branch")).toThrow("Invalid branch");
  });

  it("rejects empty strings", () => {
    expect(() => validateGitRef("", "branch")).toThrow("Invalid branch");
  });
});

describe("validatePath", () => {
  it("accepts valid paths", () => {
    expect(() => validatePath("/repo/path", "repoPath")).not.toThrow();
    expect(() => validatePath("/home/user/project", "repoPath")).not.toThrow();
    expect(() => validatePath("relative/path", "repoPath")).not.toThrow();
  });

  it("rejects paths with shell metacharacters", () => {
    expect(() => validatePath("/repo;rm -rf /", "path")).toThrow("Invalid path");
    expect(() => validatePath("/repo$(whoami)", "path")).toThrow("Invalid path");
    expect(() => validatePath("/repo`id`", "path")).toThrow("Invalid path");
    expect(() => validatePath("/repo|cat", "path")).toThrow("Invalid path");
    expect(() => validatePath("/repo&bg", "path")).toThrow("Invalid path");
    expect(() => validatePath("/repo\ncd /", "path")).toThrow("Invalid path");
  });

  it("rejects empty strings", () => {
    expect(() => validatePath("", "path")).toThrow("Invalid path");
  });
});

// ── createWorktree rejects malicious inputs ──────────────────────────────────

describe("createWorktree input validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects baseBranch starting with --", async () => {
    await expect(createWorktree("/repo", "--upload-pack=evil", "task")).rejects.toThrow(
      "Invalid baseBranch"
    );
  });

  it("rejects baseBranch with shell metacharacters", async () => {
    await expect(createWorktree("/repo", "main;rm -rf /", "task")).rejects.toThrow(
      "Invalid baseBranch"
    );
  });

  it("rejects repoPath with shell metacharacters", async () => {
    await expect(createWorktree("/repo$(whoami)", "main", "task")).rejects.toThrow(
      "Invalid repoPath"
    );
  });
});

// ── Full worktree mode (default) ──────────────────────────────────────────────

describe("createWorktree (full mode)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a full worktree with a generated branch name", async () => {
    setupExecFileMock([""]);

    const result = await createWorktree("/repo", "main", "Fix login bug");

    expect(result.branchName).toMatch(/^agent\/fix-login-bug-[a-f0-9]{6}$/);
    expect(result.path).toContain(".agent-worktrees");
    expect(result.mode).toBe("full");
    expect(execFile).toHaveBeenCalled();
  });

  it("defaults to full mode when no options are provided", async () => {
    setupExecFileMock([""]);

    const result = await createWorktree("/repo", "main", "task");

    expect(result.mode).toBe("full");
  });

  it("explicitly uses full mode when mode: 'full' is passed with -- separator", async () => {
    setupExecFileMock([""]);

    const result = await createWorktree("/repo", "main", "task", { mode: "full" });

    expect(result.mode).toBe("full");
    // 'git worktree add' should be the command used with `--` separator
    const calls = vi.mocked(execFile).mock.calls;
    const gitArgs = calls[0]![1] as string[];
    expect(gitArgs).toContain("worktree");
    expect(gitArgs).toContain("add");
    expect(gitArgs).toContain("--");
  });

  it("generates branch names from task descriptions", async () => {
    setupExecFileMock([""]);

    const result = await createWorktree("/repo", "main", "Add user AUTH!!! Feature");

    expect(result.branchName).toMatch(/^agent\/add-user-auth-feature-[a-f0-9]{6}$/);
  });

  it("truncates long task descriptions in branch names", async () => {
    setupExecFileMock([""]);

    const longDesc = "A".repeat(100);
    const result = await createWorktree("/repo", "main", longDesc);

    // Branch name should be: "agent/" + slug (max 40) + "-" + 6 hex chars
    const slugPart = result.branchName.replace(/^agent\//, "").replace(/-[a-f0-9]{6}$/, "");
    expect(slugPart.length).toBeLessThanOrEqual(40);
  });
});

// ── Lightweight worktree mode ────────────────────────────────────────────────

describe("createWorktree (lightweight mode)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a lightweight clone and returns mode: 'lightweight'", async () => {
    // Two execFile calls: git clone, then git checkout -b
    setupExecFileMock(["", ""]);

    const result = await createWorktree("/repo", "main", "Fix typo", { mode: "lightweight" });

    expect(result.branchName).toMatch(/^agent\/fix-typo-[a-f0-9]{6}$/);
    expect(result.path).toContain(".agent-worktrees");
    expect(result.mode).toBe("lightweight");
  });

  it("uses git clone --depth 1 for the shallow clone step with -- separator", async () => {
    setupExecFileMock(["", ""]);

    await createWorktree("/repo", "main", "Fix typo", { mode: "lightweight" });

    const calls = vi.mocked(execFile).mock.calls;
    // First call should be the clone
    const firstArgs = calls[0]![1] as string[];
    expect(firstArgs).toContain("clone");
    expect(firstArgs).toContain("--depth");
    expect(firstArgs).toContain("1");
    // `--` should appear to separate options from positional args
    expect(firstArgs).toContain("--");
  });

  it("creates a new branch in the cloned directory", async () => {
    setupExecFileMock(["", ""]);

    const result = await createWorktree("/repo", "main", "Fix typo", { mode: "lightweight" });

    const calls = vi.mocked(execFile).mock.calls;
    // Second call should be the branch creation
    const secondArgs = calls[1]![1] as string[];
    expect(secondArgs).toContain("checkout");
    expect(secondArgs).toContain("-b");
    expect(secondArgs).toContain(result.branchName);
  });

  it("places the clone under .agent-worktrees with the branch name as directory", async () => {
    setupExecFileMock(["", ""]);

    const result = await createWorktree("/repo", "main", "Fix typo", { mode: "lightweight" });

    expect(result.path).toMatch(/\.agent-worktrees\/agent-fix-typo-[a-f0-9]{6}$/);
  });
});

// ── removeWorktree ────────────────────────────────────────────────────────────

describe("removeWorktree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // A full worktree holds its own installed `node_modules` (2.2 GB measured on
  // an eval worktree), so `git worktree remove --force` spends the whole
  // removal recursively unlinking it — inside runGit's DEFAULT_GIT_TIMEOUT_MS.
  // When the kill lands the directory is half-deleted AND still registered, so
  // nothing retries it and the bytes stay. Node's `rm` carries no timeout and
  // `git worktree prune` is metadata-only, so the unlink belongs to `rm`.
  it("deletes a full worktree's files with rm, never with git worktree remove", async () => {
    vi.mocked(existsSync).mockReturnValueOnce(true);
    vi.mocked(rm).mockResolvedValueOnce(undefined);
    setupExecFileMock([""]);

    await removeWorktree("/repo", "/repo/.agent-worktrees/test", "full");

    expect(rm).toHaveBeenCalledWith("/repo/.agent-worktrees/test", {
      recursive: true,
      force: true,
    });
    for (const call of vi.mocked(execFile).mock.calls) {
      expect(call[1] as string[]).not.toContain("remove");
    }
  });

  it("prunes the stale registration after the files are gone", async () => {
    const order: string[] = [];
    vi.mocked(existsSync).mockReturnValueOnce(true);
    vi.mocked(rm).mockImplementationOnce(async () => {
      order.push("rm");
    });
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      order.push("git");
      const callback = args[args.length - 1];
      if (typeof callback === "function") {
        (callback as (err: null, result: { stdout: string }) => void)(null, { stdout: "" });
      }
      return {} as ReturnType<typeof execFile>;
    }) as typeof execFile);

    await removeWorktree("/repo", "/repo/.agent-worktrees/test", "full");

    const gitArgs = vi.mocked(execFile).mock.calls[0]![1] as string[];
    expect(gitArgs).toEqual(["worktree", "prune"]);
    // Pruning first would be a no-op: git keeps the registration of a worktree
    // whose directory is still on disk.
    expect(order).toEqual(["rm", "git"]);
  });

  it("cleanupWorktrees deletes the directory before pruning its registrations", async () => {
    const order: string[] = [];
    vi.mocked(existsSync).mockReturnValueOnce(true);
    vi.mocked(rm).mockImplementationOnce(async () => {
      order.push("rm");
    });
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      order.push("git");
      const callback = args[args.length - 1];
      if (typeof callback === "function") {
        (callback as (err: null, result: { stdout: string }) => void)(null, { stdout: "" });
      }
      return {} as ReturnType<typeof execFile>;
    }) as typeof execFile);

    await cleanupWorktrees("/repo");

    expect(vi.mocked(execFile).mock.calls[0]![1] as string[]).toEqual(["worktree", "prune"]);
    expect(order).toEqual(["rm", "git"]);
  });

  it("cleanupWorktrees does nothing when there is no worktrees directory", async () => {
    vi.mocked(existsSync).mockReturnValueOnce(false);

    await cleanupWorktrees("/repo");

    expect(rm).not.toHaveBeenCalled();
    expect(execFile).not.toHaveBeenCalled();
  });

  it("removes an existing lightweight worktree via rm (no git command)", async () => {
    vi.mocked(existsSync).mockReturnValueOnce(true);
    vi.mocked(rm).mockResolvedValueOnce(undefined);

    await removeWorktree("/repo", "/repo/.agent-worktrees/test", "lightweight");

    expect(execFile).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalledWith("/repo/.agent-worktrees/test", {
      recursive: true,
      force: true,
    });
  });

  it("defaults to full mode when no mode is passed", async () => {
    vi.mocked(existsSync).mockReturnValueOnce(true);
    vi.mocked(rm).mockResolvedValueOnce(undefined);
    setupExecFileMock([""]);

    await removeWorktree("/repo", "/repo/.agent-worktrees/test");
    const gitArgs = vi.mocked(execFile).mock.calls[0]![1] as string[];
    expect(gitArgs).toEqual(["worktree", "prune"]);
  });

  // `git worktree remove` refused to delete a repository's own main working
  // tree. `rm` will not, so the refusal has to be stated here or a caller that
  // passes the repo root deletes the repository.
  it("refuses to delete the repository's own root", async () => {
    await expect(removeWorktree("/repo", "/repo")).rejects.toThrow(/main working tree/i);
    expect(rm).not.toHaveBeenCalled();
    expect(execFile).not.toHaveBeenCalled();
  });

  it("skips removal if worktree does not exist", async () => {
    vi.mocked(existsSync).mockReturnValueOnce(false);

    await removeWorktree("/repo", "/repo/.agent-worktrees/nonexistent");
    expect(execFile).not.toHaveBeenCalled();
    expect(rm).not.toHaveBeenCalled();
  });
});

// ── commitChanges ─────────────────────────────────────────────────────────────

describe("commitChanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("adds and commits changes, returns SHA", async () => {
    setupExecFileMock(["", "M src/index.ts", "", "abc123"]);

    const sha = await commitChanges("/worktree", "feat: test commit");
    expect(sha).toBe("abc123");
  });

  it("returns empty string when there are no changes", async () => {
    setupExecFileMock(["", ""]);

    const sha = await commitChanges("/worktree", "feat: nothing");
    expect(sha).toBe("");
  });

  // Non-publishing session rule (amendment 2026-09-29): a `createPr: false`
  // session commits with git's own --no-verify; every other caller keeps the
  // hooked form byte-for-byte.
  function commitArgs(): string[] | undefined {
    const call = vi
      .mocked(execFile)
      .mock.calls.find((c) => c[0] === "git" && (c[1] as string[])[0] === "commit");
    return call?.[1] as string[] | undefined;
  }

  it("adds --no-verify to the commit when asked", async () => {
    setupExecFileMock(["", "M src/index.ts", "", "abc123"]);

    await commitChanges("/worktree", "feat: msg", { noVerify: true });
    expect(commitArgs()).toEqual(["commit", "--no-verify", "-m", "feat: msg"]);
  });

  it("issues today's hooked commit with no options", async () => {
    setupExecFileMock(["", "M src/index.ts", "", "abc123"]);

    await commitChanges("/worktree", "feat: msg");
    expect(commitArgs()).toEqual(["commit", "-m", "feat: msg"]);
  });

  it("issues today's hooked commit with noVerify: false", async () => {
    setupExecFileMock(["", "M src/index.ts", "", "abc123"]);

    await commitChanges("/worktree", "feat: msg", { noVerify: false });
    expect(commitArgs()).toEqual(["commit", "-m", "feat: msg"]);
  });

  it("returns empty string without committing when nothing is staged, even with noVerify", async () => {
    setupExecFileMock(["", ""]);

    const sha = await commitChanges("/worktree", "feat: nothing", { noVerify: true });
    expect(sha).toBe("");
    expect(commitArgs()).toBeUndefined();
  });
});

// ── commitAndPush ─────────────────────────────────────────────────────────────
// Feedback-loop commit path: stage → commit → push the branch, reusing the
// validated `commitChanges` + `pushBranch` helpers (defence-in-depth against
// git argument injection). Must not push when there is nothing to commit.

const BASE_SHA = "a".repeat(40);

describe("commitAndPush", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stages, commits, then pushes the resolved HEAD branch when there are changes", async () => {
    // commitChanges: add -A, status --porcelain (dirty), commit, rev-parse HEAD;
    // then commitAndPush resolves the current branch (rev-parse --abbrev-ref), counts
    // the commits ahead of the remote branch (rev-list), and pushes.
    setupExecFileMock(["agent/fix-bug-abc123", "", "M src/index.ts", "", "abc123", "1", ""]);

    await commitAndPush("/worktree", "agent/fix-bug-abc123", "fix: address feedback", BASE_SHA);

    const gitCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "git");
    const pushCall = gitCalls.find((call) => (call[1] as string[]).includes("push"));
    expect(pushCall).toBeDefined();
    expect(pushCall![1]).toContain("agent/fix-bug-abc123");
  });

  it("commits with the hooked form (no --no-verify)", async () => {
    setupExecFileMock(["agent/fix-bug-abc123", "", "M src/index.ts", "", "abc123", "1", ""]);

    await commitAndPush("/worktree", "agent/fix-bug-abc123", "fix: address feedback", BASE_SHA);

    const commitCall = vi
      .mocked(execFile)
      .mock.calls.find((c) => c[0] === "git" && (c[1] as string[])[0] === "commit");
    expect(commitCall![1]).toEqual(["commit", "-m", "fix: address feedback"]);
  });

  it("does not push when there is nothing to commit and HEAD is not ahead", async () => {
    // add -A, status --porcelain (clean), rev-parse --abbrev-ref, rev-list → 0.
    setupExecFileMock(["agent/fix-bug-abc123", "", "", "0"]);

    await commitAndPush("/worktree", "agent/fix-bug-abc123", "fix: nothing", BASE_SHA);

    const gitCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "git");
    const pushCall = gitCalls.find((call) => (call[1] as string[]).includes("push"));
    expect(pushCall).toBeUndefined();
  });

  it("rejects a malformed branch name before any subprocess (defence-in-depth)", async () => {
    await expect(commitAndPush("/worktree", "--upload-pack=evil", "msg", BASE_SHA)).rejects.toThrow(
      "Invalid branchName"
    );
    expect(execFile).not.toHaveBeenCalled();
  });

  it("rejects a worktree path with shell metacharacters before any subprocess", async () => {
    await expect(
      commitAndPush("/worktree$(whoami)", "agent/fix-bug-abc123", "msg", BASE_SHA)
    ).rejects.toThrow("Invalid worktreePath");
    expect(execFile).not.toHaveBeenCalled();
  });
});

// ── resolveRepoIdentity ───────────────────────────────────────────────────────
// Repo-identity seam for the feedback loop: `gh repo view --json owner,name`,
// parsed into { owner, repo }. No caching — each call re-resolves.

describe("resolveRepoIdentity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parses the gh repo-view JSON into owner/repo", async () => {
    setupExecFileMock([JSON.stringify({ owner: { login: "acme" }, name: "widgets" })]);

    const identity = await resolveRepoIdentity("/worktree");

    expect(identity).toEqual({ owner: "acme", repo: "widgets" });
    const ghCall = vi.mocked(execFile).mock.calls.find((call) => call[0] === "gh");
    expect(ghCall).toBeDefined();
    expect(ghCall![1]).toEqual(["repo", "view", "--json", "owner,name"]);
  });

  it("rejects a worktree path with shell metacharacters before any subprocess", async () => {
    await expect(resolveRepoIdentity("/worktree$(whoami)")).rejects.toThrow("Invalid worktreePath");
    expect(execFile).not.toHaveBeenCalled();
  });
});

// ── hasChanges ────────────────────────────────────────────────────────────────

describe("hasChanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true when there are changes", async () => {
    setupExecFileMock(["M src/index.ts"]);

    const result = await hasChanges("/worktree");
    expect(result).toBe(true);
  });

  it("returns false when there are no changes", async () => {
    setupExecFileMock([""]);

    const result = await hasChanges("/worktree");
    expect(result).toBe(false);
  });
});

// ── syncLockfileIfNeeded (sentinel) ──────────────────────────────────────────

describe("syncLockfileIfNeeded", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports INSTALL_SENTINEL_FILENAME as '.worktree-installed'", () => {
    expect(INSTALL_SENTINEL_FILENAME).toBe(".worktree-installed");
  });

  it("skips pnpm install when sentinel file is present", async () => {
    vi.mocked(existsSync).mockReturnValue(true);

    await syncLockfileIfNeeded("/worktree");

    const pnpmCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "pnpm");
    expect(pnpmCalls).toHaveLength(0);
  });

  it("runs pnpm install --frozen-lockfile when sentinel is absent", async () => {
    vi.mocked(existsSync).mockReturnValue(false);
    setupExecFileMock([""]);

    await syncLockfileIfNeeded("/worktree");

    const pnpmCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "pnpm");
    expect(pnpmCalls).toHaveLength(1);
    expect(pnpmCalls[0]![1]).toEqual(["install", "--frozen-lockfile"]);
  });

  it("regenerates lockfile when frozen install fails and sentinel is absent", async () => {
    vi.mocked(existsSync).mockReturnValue(false);

    let callCount = 0;
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      const callback = args[args.length - 1];
      callCount++;
      if (callCount === 1) {
        // First call: pnpm install --frozen-lockfile fails (lockfile out of sync)
        (callback as (err: Error) => void)(new Error("lockfile out of sync"));
      } else {
        // Subsequent calls (pnpm install + git add + git commit) succeed
        (callback as (err: null, result: { stdout: string }) => void)(null, { stdout: "" });
      }
      return {} as ReturnType<typeof execFile>;
    }) as typeof execFile);

    await syncLockfileIfNeeded("/worktree");

    // Should have called pnpm install (without --frozen-lockfile) to regenerate
    const pnpmCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "pnpm");
    expect(pnpmCalls).toHaveLength(2);
    expect(pnpmCalls[1]![1]).toEqual(["install"]);
  });
});

// ── git subprocess timeouts ─────────────────────────────────────────────────
// A hung `git` call (stuck lock, network stall) must fail fast rather than
// blocking the session indefinitely — every git call needs a numeric timeout.

describe("git subprocess timeout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes a numeric timeout on the shared git() helper (via commitChanges)", async () => {
    setupExecFileMock(["", "M src/index.ts", "", "abc123"]);

    await commitChanges("/worktree", "feat: test commit");

    const gitCalls = vi.mocked(execFile).mock.calls.filter((call) => call[0] === "git");
    expect(gitCalls.length).toBeGreaterThan(0);
    for (const call of gitCalls) {
      const options = call[2] as { timeout?: number };
      expect(typeof options.timeout).toBe("number");
      expect(options.timeout).toBeGreaterThan(0);
    }
  });

  it("passes a numeric timeout on the direct `git clone` call (lightweight worktree)", async () => {
    setupExecFileMock(["", ""]);

    await createWorktree("/repo", "main", "Fix typo", { mode: "lightweight" });

    const calls = vi.mocked(execFile).mock.calls;
    const cloneArgs = calls[0]![1] as string[];
    expect(cloneArgs).toContain("clone");
    const cloneOptions = calls[0]![2] as { timeout?: number };
    expect(typeof cloneOptions.timeout).toBe("number");
    expect(cloneOptions.timeout).toBeGreaterThan(0);
  });
});
