import { describe, test, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { readBranchTip } from "../reap-worktree-holds.mjs";
import { buildReapInventory, decideWorktreeReap, removeWorktree } from "../reap-worktrees.mjs";

// #11411: a merged PR only preserves the commits it carried. A local commit
// made afterwards lives nowhere else, so the branch tip must still be the
// merged PR's head. gh and lsof are fakes; git is fake or a throwaway repo.

const BASE = "/repo/.claude/worktrees";
const MERGED_OID = "a".repeat(40);
const LATER_OID = "b".repeat(40);
const RETAINED = { eligible: false, reason: "tip-not-merged-head" };

const MERGED = {
  branch: "some-branch",
  isLive: false,
  hasOpenPr: false,
  isRecentlyActive: false,
  hasMergedPr: true,
  isDirty: false,
};

const throwing = () => {
  throw new Error("command failed");
};

describe("readBranchTip", () => {
  test("is the commit of the local branch", () => {
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return `${MERGED_OID}\n`;
    };
    expect(readBranchTip("feat/x", { exec })).toBe(MERGED_OID);
    expect(calls).toEqual([["git", "rev-parse", "--verify", "refs/heads/feat/x"]]);
  });

  test("is null when git fails or there is no branch", () => {
    expect(readBranchTip("feat/x", { exec: throwing })).toBeNull();
    expect(readBranchTip(null, { exec: () => MERGED_OID })).toBeNull();
  });
});

describe.each(["agent-abc", "hand-made"])("decideWorktreeReap tip check: %s", (leaf) => {
  const worktree = { ...MERGED, path: `${BASE}/${leaf}`, mergedHeadOids: [MERGED_OID] };

  test("reaps when the tip is a merged PR head", () => {
    expect(decideWorktreeReap({ ...worktree, tipOid: MERGED_OID }).eligible).toBe(true);
  });

  test("reaps when the tip is an ancestor of a merged PR head (e.g. GitHub update-branch)", () => {
    expect(
      decideWorktreeReap({ ...worktree, tipOid: LATER_OID, tipInMergedHead: true }).eligible
    ).toBe(true);
  });

  test("retains when the tip moved past the merged head", () => {
    expect(decideWorktreeReap({ ...worktree, tipOid: LATER_OID })).toEqual(RETAINED);
  });

  test("retains when the tip or the merged head is unknown", () => {
    expect(decideWorktreeReap(worktree)).toEqual(RETAINED);
    expect(decideWorktreeReap({ ...worktree, tipOid: null })).toEqual(RETAINED);
    expect(
      decideWorktreeReap({ ...worktree, tipOid: MERGED_OID, mergedHeadOids: undefined })
    ).toEqual(RETAINED);
    expect(decideWorktreeReap({ ...worktree, tipOid: MERGED_OID, mergedHeadOids: [] })).toEqual(
      RETAINED
    );
  });
});

describe("buildReapInventory tip check", () => {
  let root;

  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function decide({ tip = MERGED_OID, prs }) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "reap-tip-inv-"));
    const wtPath = path.join(root, ".claude", "worktrees", "agent-fixture");
    fs.mkdirSync(wtPath, { recursive: true });
    const exec = (cmd, args) => {
      if (cmd === "lsof") {
        throw Object.assign(new Error("no matches"), { status: 1, stdout: "" });
      }
      if (cmd === "gh" && args.includes("open")) return "[]";
      if (cmd === "gh") {
        expect(args.at(-1)).toContain("headRefOid");
        return JSON.stringify(prs);
      }
      if (args[0] === "rev-parse") return tip === null ? throwing() : `${tip}\n`;
      return `worktree ${wtPath}\nHEAD abc\nbranch refs/heads/some-branch\n`;
    };
    const [worktree] = buildReapInventory({ cwd: root, exec });
    return decideWorktreeReap(worktree);
  }

  const merged = (headRefOid) => ({ number: 1, mergedAt: "2026-12-08T00:00:00Z", headRefOid });

  test("reaps when the tip matches any merged PR of the branch", () => {
    expect(decide({ prs: [merged(LATER_OID), merged(MERGED_OID)] }).eligible).toBe(true);
  });

  test("retains a local commit made after the merge", () => {
    expect(decide({ tip: LATER_OID, prs: [merged(MERGED_OID)] })).toEqual(RETAINED);
  });

  test("retains when only an unmerged PR has the tip as its head", () => {
    const closed = { number: 2, mergedAt: null, headRefOid: LATER_OID };
    expect(decide({ tip: LATER_OID, prs: [merged(MERGED_OID), closed] })).toEqual(RETAINED);
  });

  test("retains when gh omits headRefOid or git cannot read the tip", () => {
    expect(decide({ prs: [merged(undefined)] })).toEqual(RETAINED);
    expect(decide({ tip: null, prs: [merged(MERGED_OID)] })).toEqual(RETAINED);
  });
});

describe("removal against a throwaway repo", () => {
  let repoDir;

  afterEach(() => {
    if (repoDir) fs.rmSync(repoDir, { recursive: true, force: true });
    repoDir = undefined;
  });

  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

  test.each(["agent-fixture", "hand-made"])(
    "keeps %s and its branch when a commit lands after inventory",
    (leaf) => {
      repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "reap-tip-repo-"));
      git(repoDir, "init", "-q", "-b", "main");
      git(repoDir, "config", "user.email", "test@example.com");
      git(repoDir, "config", "user.name", "Test");
      git(repoDir, "commit", "-q", "--allow-empty", "-m", "init");
      const wtPath = path.join(repoDir, ".claude", "worktrees", leaf);
      git(repoDir, "worktree", "add", "-q", "-b", "feat/x", wtPath, "main");
      const tipOid = readBranchTip("feat/x", { cwd: repoDir });

      git(wtPath, "commit", "-q", "--allow-empty", "-m", "never pushed");

      expect(() =>
        removeWorktree(
          { ...MERGED, path: wtPath, branch: "feat/x", tipOid, mergedHeadOids: [tipOid] },
          { cwd: repoDir }
        )
      ).toThrow(/tip-not-merged-head/);
      expect(fs.existsSync(wtPath)).toBe(true);
      expect(git(repoDir, "branch", "--list", "feat/x").trim()).not.toBe("");
    }
  );
});
