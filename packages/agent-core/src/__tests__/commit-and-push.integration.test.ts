// commitAndPush against real repositories and a bare remote. The feedback-loop
// agent may commit but not push, so the tree is often already clean here.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitAndPush } from "../worktree-manager.js";

const BRANCH = "agent/fix";

describe("commitAndPush with real git", () => {
  let root: string;
  let remote: string;
  let work: string;

  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const remoteHead = (): string => git(remote, "rev-parse", BRANCH);
  const edit = (name: string): void => writeFileSync(join(work, name), name);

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

    root = mkdtempSync(join(tmpdir(), "commit-and-push-"));
    remote = join(root, "remote.git");
    work = join(root, "work");
    git(root, "init", "--bare", remote);
    git(root, "clone", remote, work);
    git(work, "checkout", "-b", BRANCH);
    edit("first");
    git(work, "add", "-A");
    git(work, "commit", "-m", "first");
    git(work, "push", "-u", "origin", BRANCH);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("pushes a commit the agent already made, leaving nothing to commit", async () => {
    edit("agent-fix");
    git(work, "add", "-A");
    git(work, "commit", "-m", "agent commit");

    await commitAndPush(work, BRANCH, "fix: address PR feedback");

    expect(remoteHead()).toBe(git(work, "rev-parse", "HEAD"));
    expect(git(remote, "log", "-1", "--format=%s", BRANCH)).toBe("agent commit");
  });

  it("commits and pushes changes the agent left uncommitted", async () => {
    edit("uncommitted");

    await commitAndPush(work, BRANCH, "fix: address PR feedback");

    expect(git(remote, "log", "-1", "--format=%s", BRANCH)).toBe("fix: address PR feedback");
  });

  it("does not push when HEAD is not ahead, even if the remote has moved on", async () => {
    const other = join(root, "other");
    git(root, "clone", "--branch", BRANCH, remote, other);
    writeFileSync(join(other, "theirs"), "theirs");
    git(other, "add", "-A");
    git(other, "commit", "-m", "theirs");
    git(other, "push");
    git(work, "fetch");
    const before = remoteHead();

    await expect(commitAndPush(work, BRANCH, "fix: nothing")).resolves.toBeUndefined();

    expect(remoteHead()).toBe(before);
  });

  it("pushes a branch that has never been pushed", async () => {
    git(work, "push", "origin", "--delete", BRANCH);

    await commitAndPush(work, BRANCH, "fix: nothing");

    expect(remoteHead()).toBe(git(work, "rev-parse", "HEAD"));
  });

  it.each([
    ["another branch", ["checkout", "-b", "elsewhere"]],
    ["a detached HEAD", ["checkout", "--detach"]],
  ])("refuses to commit or push from %s", async (_, checkout) => {
    git(work, ...checkout);
    edit("agent-fix");
    git(work, "add", "-A");
    git(work, "commit", "-m", "agent commit");
    edit("uncommitted");
    const head = git(work, "rev-parse", "HEAD");
    const refsBefore = git(remote, "for-each-ref");

    await expect(commitAndPush(work, BRANCH, "fix: address PR feedback")).rejects.toThrow(
      `expected branch "${BRANCH}"`
    );

    expect(git(remote, "for-each-ref")).toBe(refsBefore);
    expect(git(work, "rev-parse", "HEAD")).toBe(head);
  });
});
