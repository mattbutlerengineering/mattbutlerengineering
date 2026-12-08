import { describe, test, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import {
  parseConductorItemPath,
  isConductorBatchClosed,
  isIssueClosed,
  hasUncommittedWork,
} from "../reap-worktree-holds.mjs";
import { buildReapInventory, decideWorktreeReap, removeWorktree } from "../reap-worktrees.mjs";

// #11409: a merged PR proves neither that a conductor item is finished (one
// item can merge several PRs) nor that a hand-created tree holds no unsaved
// work. All git/gh/lsof calls are fakes, except the throwaway-repo block.

const BASE = "/repo/.claude/worktrees";
const OPEN_ROWS = '{"kind":"plan"}\n{"kind":"state"}\n';
const CLOSED_ROWS = '{"kind":"plan"}\n{"kind":"close"}\n';

const throwing = () => {
  throw new Error("command failed");
};

const MERGED = {
  branch: "some-branch",
  isLive: false,
  hasOpenPr: false,
  isRecentlyActive: false,
  hasMergedPr: true,
  tipOid: "abc",
  mergedHeadOids: ["abc"],
};

describe("parseConductorItemPath", () => {
  test("reads batch and issue number from an item worktree", () => {
    expect(parseConductorItemPath(`${BASE}/conductor-b20261207-11360`)).toEqual({
      batch: "b20261207",
      issue: 11360,
    });
  });

  test("keeps hyphens inside the batch name", () => {
    expect(parseConductorItemPath(`${BASE}/conductor-sdlc-ci-6655`)).toEqual({
      batch: "sdlc-ci",
      issue: 6655,
    });
  });

  test("is null for a batch worktree and for an unrelated one", () => {
    expect(parseConductorItemPath(`${BASE}/conductor-b20261207`)).toBeNull();
    expect(parseConductorItemPath(`${BASE}/conductor-sdlc-ci`)).toBeNull();
    expect(parseConductorItemPath(`${BASE}/floor-plan-chat`)).toBeNull();
  });
});

describe("isConductorBatchClosed", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "reap-holds-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function writeBatchLedger(content) {
    const dir = path.join(root, "conductor-b1", "docs", "factory", "batches", "b1");
    fs.mkdirSync(dir, { recursive: true });
    if (content !== null) fs.writeFileSync(path.join(dir, "ledger.jsonl"), content);
  }

  const check = (exec = throwing) => isConductorBatchClosed("b1", { worktreesRoot: root, exec });

  test("false while the batch worktree ledger has no close row", () => {
    writeBatchLedger(OPEN_ROWS);
    expect(check(() => CLOSED_ROWS)).toBe(false);
  });

  test("true when the batch worktree ledger has a close row", () => {
    writeBatchLedger(CLOSED_ROWS);
    expect(check()).toBe(true);
  });

  test("false when the batch worktree exists but its ledger cannot be read", () => {
    writeBatchLedger(null);
    expect(check(() => CLOSED_ROWS)).toBe(false);
  });

  test("false when a ledger line is malformed", () => {
    writeBatchLedger(`${CLOSED_ROWS}not json\n`);
    expect(check()).toBe(false);
  });

  test("without a batch worktree, reads the ledger on origin/main", () => {
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return CLOSED_ROWS;
    };
    expect(check(exec)).toBe(true);
    expect(calls).toEqual([["git", "show", "origin/main:docs/factory/batches/b1/ledger.jsonl"]]);
  });

  test("false when neither the batch worktree nor origin/main has the ledger", () => {
    expect(check()).toBe(false);
  });
});

describe("isIssueClosed", () => {
  test("true only for a CLOSED issue", () => {
    expect(isIssueClosed(7, { exec: () => '{"state":"CLOSED"}' })).toBe(true);
    expect(isIssueClosed(7, { exec: () => '{"state":"OPEN"}' })).toBe(false);
  });

  test("false when gh errors or answers garbage", () => {
    expect(isIssueClosed(7, { exec: throwing })).toBe(false);
    expect(isIssueClosed(7, { exec: () => "nope" })).toBe(false);
  });
});

describe("hasUncommittedWork", () => {
  test("false only for an empty porcelain status", () => {
    expect(hasUncommittedWork("/wt", { exec: () => "" })).toBe(false);
    expect(hasUncommittedWork("/wt", { exec: () => " M a.js\n" })).toBe(true);
    expect(hasUncommittedWork("/wt", { exec: () => "?? new.txt\n" })).toBe(true);
  });

  test("true when git status cannot run", () => {
    expect(hasUncommittedWork("/wt", { exec: throwing })).toBe(true);
  });
});

describe("decideWorktreeReap holds", () => {
  const item = { ...MERGED, path: `${BASE}/conductor-b1-7`, isDirty: false };
  const hand = { ...MERGED, path: `${BASE}/floor-plan-chat` };

  test("retains a conductor item while its batch is open", () => {
    expect(decideWorktreeReap({ ...item, batchClosed: false, issueClosed: true })).toEqual({
      eligible: false,
      reason: "conductor-batch-open",
    });
  });

  test("retains a conductor item while its issue is open", () => {
    expect(decideWorktreeReap({ ...item, batchClosed: true, issueClosed: false })).toEqual({
      eligible: false,
      reason: "conductor-issue-open",
    });
  });

  test("retains a conductor item whose state was never determined", () => {
    expect(decideWorktreeReap(item).eligible).toBe(false);
  });

  test("reaps a clean conductor item once batch and issue are closed", () => {
    expect(decideWorktreeReap({ ...item, batchClosed: true, issueClosed: true })).toEqual({
      eligible: true,
      reason: "eligible-merged",
    });
  });

  test("retains a hand-created worktree that is dirty or of unknown state", () => {
    const retained = { eligible: false, reason: "uncommitted-work" };
    expect(decideWorktreeReap({ ...hand, isDirty: true })).toEqual(retained);
    expect(decideWorktreeReap(hand)).toEqual(retained);
  });

  test("still reaps a dirty agent worktree (prettier-hook noise)", () => {
    expect(
      decideWorktreeReap({ ...MERGED, path: `${BASE}/agent-abc`, isDirty: true }).eligible
    ).toBe(true);
  });
});

describe("removeWorktree holds", () => {
  test("refuses a dirty hand-created worktree without shelling out", () => {
    expect(() =>
      removeWorktree(
        { ...MERGED, path: `${BASE}/floor-plan-chat`, isDirty: true },
        { exec: throwing }
      )
    ).toThrow(/refus/i);
  });

  test("refuses a conductor item of an open batch without shelling out", () => {
    expect(() =>
      removeWorktree(
        {
          ...MERGED,
          path: `${BASE}/conductor-b1-7`,
          isDirty: false,
          batchClosed: false,
          issueClosed: true,
        },
        { exec: throwing }
      )
    ).toThrow(/refus/i);
  });

  test("forces removal for agent worktrees only", () => {
    const calls = [];
    const exec = (cmd, args) => {
      if (args[0] === "rev-parse") return "abc\n";
      if (args[0] !== "branch") calls.push(args);
    };
    removeWorktree({ ...MERGED, path: `${BASE}/agent-abc` }, { exec });
    removeWorktree({ ...MERGED, path: `${BASE}/floor-plan-chat`, isDirty: false }, { exec });
    expect(calls).toEqual([
      ["worktree", "remove", "--force", `${BASE}/agent-abc`],
      ["-c", "status.showUntrackedFiles=normal", "worktree", "remove", `${BASE}/floor-plan-chat`],
    ]);
  });
});

describe("buildReapInventory holds", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "reap-holds-inv-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function makeWorktree(leaf) {
    const wtPath = path.join(root, ".claude", "worktrees", leaf);
    fs.mkdirSync(wtPath, { recursive: true });
    const file = path.join(wtPath, "notes.txt");
    fs.writeFileSync(file, "x");
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    fs.utimesSync(file, old, old);
    return wtPath;
  }

  function makeExec(wtPath, { porcelain = "", ledger = OPEN_ROWS, issueState = "OPEN" } = {}) {
    return (cmd, args) => {
      if (cmd === "lsof") {
        throw Object.assign(new Error("no matches"), { status: 1, stdout: "" });
      }
      if (cmd === "gh" && args[0] === "issue") return JSON.stringify({ state: issueState });
      if (cmd === "gh" && args.includes("open")) return "[]";
      if (cmd === "gh") {
        return '[{"number":1,"mergedAt":"2026-12-08T00:00:00Z","headRefOid":"abc"}]';
      }
      if (args[0] === "rev-parse") return "abc\n";
      if (args.includes("status")) return porcelain;
      if (args[0] === "show") return ledger;
      return `worktree ${wtPath}\nHEAD abc\nbranch refs/heads/some-branch\n`;
    };
  }

  const decide = (leaf, answers) => {
    const wtPath = makeWorktree(leaf);
    const [worktree] = buildReapInventory({ cwd: root, exec: makeExec(wtPath, answers) });
    return decideWorktreeReap(worktree);
  };

  test("retains the observed case: merged branch, batch still open", () => {
    expect(decide("conductor-b20261207-11360")).toEqual({
      eligible: false,
      reason: "conductor-batch-open",
    });
  });

  test("retains a conductor item of a closed batch whose issue is open", () => {
    expect(decide("conductor-b1-7", { ledger: CLOSED_ROWS }).reason).toBe("conductor-issue-open");
  });

  test("reaps a conductor item when batch and issue are closed", () => {
    expect(decide("conductor-b1-7", { ledger: CLOSED_ROWS, issueState: "CLOSED" }).eligible).toBe(
      true
    );
  });

  test("retains a hand-created worktree with untracked files", () => {
    expect(decide("floor-plan-chat", { porcelain: "?? new.txt\n" }).reason).toBe(
      "uncommitted-work"
    );
  });

  test("reaps a clean merged hand-created worktree", () => {
    expect(decide("floor-plan-chat").eligible).toBe(true);
  });
});

describe("hand-created removal against a throwaway repo", () => {
  let repoDir;

  afterEach(() => {
    if (repoDir) fs.rmSync(repoDir, { recursive: true, force: true });
    repoDir = undefined;
  });

  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

  test("a file created after inventory survives: git refuses without --force", () => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "reap-holds-repo-"));
    git(repoDir, "init", "-q", "-b", "main");
    git(repoDir, "config", "user.email", "test@example.com");
    git(repoDir, "config", "user.name", "Test");
    git(repoDir, "config", "status.showUntrackedFiles", "no");
    git(repoDir, "commit", "-q", "--allow-empty", "-m", "init");
    const wtPath = path.join(repoDir, ".claude", "worktrees", "hand-made");
    git(repoDir, "worktree", "add", "-q", "-b", "feat/x", wtPath, "main");
    expect(hasUncommittedWork(wtPath)).toBe(false);

    fs.writeFileSync(path.join(wtPath, "late.txt"), "unsaved\n");

    // Untracked files are seen even when the user's git config hides them.
    expect(hasUncommittedWork(wtPath)).toBe(true);
    // The config stays set: removal itself must override it (#11411).
    const tipOid = git(repoDir, "rev-parse", "feat/x").trim();
    expect(() =>
      removeWorktree(
        {
          path: wtPath,
          branch: "feat/x",
          hasMergedPr: true,
          isDirty: false,
          mergedHeadOids: [tipOid],
        },
        { cwd: repoDir }
      )
    ).toThrow(/worktree remove/);
    expect(fs.existsSync(path.join(wtPath, "late.txt"))).toBe(true);
    expect(git(repoDir, "branch", "--list", "feat/x").trim()).not.toBe("");
  });
});
