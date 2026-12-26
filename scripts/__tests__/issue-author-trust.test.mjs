import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  APPROVAL_LABEL,
  checkIssue,
  decideGate,
  evaluateIssueTrust,
  isTrustedAuthor,
  splitByAuthorTrust,
} from "../issue-author-trust.mjs";
import { runPromote } from "../promote-unblocked-issues.mjs";
import { claimableReady, formatReport } from "../filter-actionable-ready.mjs";
import { runStaleInProgress } from "../stale-in-progress.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const issue = (over = {}) => ({
  number: 5,
  repository_url: "https://api.github.com/repos/acme/repo",
  user: { login: "stranger", type: "User" },
  author_association: "NONE",
  labels: [],
  ...over,
});
const approvedIssue = issue({ labels: [{ name: APPROVAL_LABEL }] });
const labelEvent = (event, login, type = "User") => ({
  event,
  label: { name: APPROVAL_LABEL },
  actor: { login, type },
});

describe("isTrustedAuthor", () => {
  it.each(["OWNER", "MEMBER", "COLLABORATOR"])("trusts %s", (association) => {
    expect(isTrustedAuthor(issue({ author_association: association }))).toBe(true);
  });

  it.each(["NONE", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "MANNEQUIN", undefined])(
    "does not trust %s",
    (association) => {
      expect(isTrustedAuthor(issue({ author_association: association }))).toBe(false);
    }
  );

  it("trusts the github-actions bot, which files the repo's own issues", () => {
    const user = { login: "github-actions[bot]", type: "Bot" };
    expect(isTrustedAuthor(issue({ user, author_association: "CONTRIBUTOR" }))).toBe(true);
  });

  it("does not trust another bot, or a user account borrowing the bot login", () => {
    expect(isTrustedAuthor(issue({ user: { login: "other[bot]", type: "Bot" } }))).toBe(false);
    expect(isTrustedAuthor(issue({ user: { login: "github-actions[bot]", type: "User" } }))).toBe(
      false
    );
  });

  it("fails closed on a missing issue or author", () => {
    expect(isTrustedAuthor(undefined)).toBe(false);
    expect(isTrustedAuthor({})).toBe(false);
  });
});

describe("evaluateIssueTrust", () => {
  it("clears an outsider issue the Owner approved", () => {
    const result = evaluateIssueTrust(approvedIssue, [labelEvent("labeled", "acme")]);
    expect(result.cleared).toBe(true);
  });

  it.each([
    ["no approval label", issue(), [labelEvent("labeled", "acme")]],
    ["no label event", approvedIssue, []],
    ["events unavailable", approvedIssue, undefined],
    ["applied by the author", approvedIssue, [labelEvent("labeled", "stranger")]],
    ["applied by a bot", approvedIssue, [labelEvent("labeled", "github-actions[bot]", "Bot")]],
    [
      "last applied by a non-owner",
      approvedIssue,
      [labelEvent("labeled", "acme"), labelEvent("labeled", "stranger")],
    ],
    [
      "removed since",
      approvedIssue,
      [labelEvent("labeled", "acme"), labelEvent("unlabeled", "acme")],
    ],
    [
      "repository unknown",
      { ...approvedIssue, repository_url: undefined },
      [labelEvent("labeled", "acme")],
    ],
  ])("refuses: %s", (_name, subject, events) => {
    expect(evaluateIssueTrust(subject, events).cleared).toBe(false);
  });
});

describe("checkIssue", () => {
  it("does not read events for a trusted author", () => {
    const gh = vi.fn(() => JSON.stringify(issue({ author_association: "OWNER" })));
    expect(checkIssue(5, gh).cleared).toBe(true);
    expect(gh).toHaveBeenCalledTimes(1);
  });

  it("reads every page of events for an outsider", () => {
    const gh = vi.fn((args) =>
      args.includes("--slurp")
        ? JSON.stringify([[], [labelEvent("labeled", "acme")]])
        : JSON.stringify(approvedIssue)
    );
    expect(checkIssue(5, gh).cleared).toBe(true);
  });

  it("fails closed when GitHub cannot be read", () => {
    const gh = () => {
      throw new Error("HTTP 403");
    };
    expect(checkIssue(5, gh)).toEqual({ cleared: false, reason: "lookup failed: HTTP 403" });
  });
});

describe("splitByAuthorTrust", () => {
  it("drops unapproved outsider issues from a ready queue", () => {
    const trusted = issue({ number: 1, author_association: "OWNER" });
    const outsider = issue({ number: 2 });
    const { cleared, held } = splitByAuthorTrust([trusted, outsider], () => []);
    expect(cleared.map((i) => i.number)).toEqual([1]);
    expect(held.map((h) => h.issue.number)).toEqual([2]);
  });

  it("holds an issue whose events lookup throws", () => {
    const { held } = splitByAuthorTrust([approvedIssue], () => {
      throw new Error("boom");
    });
    expect(held).toHaveLength(1);
  });
});

describe("decideGate", () => {
  const sender = { login: "stranger" };

  it("strips work labels and hands a new outsider issue to the Owner", () => {
    const subject = issue({ labels: [{ name: "ready" }] });
    expect(decideGate({ action: "opened", issue: subject, sender, events: [] })).toEqual({
      remove: ["ready"],
      add: ["ready-for-human"],
    });
  });

  it("strips a `ready` added to an unapproved outsider issue", () => {
    const subject = issue({ labels: [{ name: "ready" }, { name: "in-progress" }] });
    expect(decideGate({ action: "labeled", issue: subject, sender, events: [] })).toEqual({
      remove: ["ready", "in-progress"],
      add: [],
    });
  });

  it("leaves an approved issue alone", () => {
    const events = [labelEvent("labeled", "acme")];
    const result = decideGate({ action: "labeled", issue: approvedIssue, sender, events });
    expect(result).toEqual({ remove: [], add: [] });
  });

  it("leaves a trusted author's issue alone", () => {
    const subject = issue({ author_association: "OWNER", labels: [{ name: "ready" }] });
    const result = decideGate({ action: "edited", issue: subject, sender, events: [] });
    expect(result).toEqual({ remove: [], add: [] });
  });

  it.each(["title", "body"])("revokes approval when a non-owner edits the %s", (field) => {
    const subject = issue({ labels: [{ name: APPROVAL_LABEL }, { name: "ready" }] });
    const events = [labelEvent("labeled", "acme")];
    const changes = { [field]: { from: "old" } };
    expect(decideGate({ action: "edited", issue: subject, sender, events, changes })).toEqual({
      remove: [APPROVAL_LABEL, "ready"],
      add: ["ready-for-human"],
    });
  });

  it("keeps approval when the Owner edits", () => {
    const events = [labelEvent("labeled", "acme")];
    const result = decideGate({
      action: "edited",
      issue: approvedIssue,
      sender: { login: "acme" },
      events,
      changes: { body: { from: "old" } },
    });
    expect(result).toEqual({ remove: [], add: [] });
  });
});

describe("claimableReady", () => {
  it("never hands the drain an unapproved outsider issue", () => {
    const owner = issue({ number: 1, author_association: "OWNER" });
    const outsider = issue({ number: 2, title: "Plausible bug", labels: [{ name: "ready" }] });
    const { actionable, skipped } = claimableReady([owner, outsider], () => []);
    expect(actionable.map((i) => i.number)).toEqual([1]);
    expect(skipped.map((s) => s.issue.number)).toEqual([2]);
    expect(formatReport({ actionable, skipped })).not.toContain("Plausible bug");
  });
});

describe("automated requeue and promotion", () => {
  it("promote-unblocked skips a held issue and leaves its labels alone", async () => {
    const calls = [];
    const promoted = await runPromote({
      listOpenIssues: async () => [
        { number: 1, body: "Depends on: #9", labels: ["blocked"] },
        { number: 2, body: "Depends on: #9", labels: [] },
      ],
      getIssueState: async () => "closed",
      isCleared: async (i) => i.number === 2,
      labelReady: async (n) => calls.push(`ready:${n}`),
      unlabelBlocked: async (n) => calls.push(`unblock:${n}`),
    });
    expect(promoted).toEqual([2]);
    expect(calls).toEqual(["ready:2"]);
  });

  it("promote-unblocked holds everything when no check is supplied", async () => {
    const promoted = await runPromote({
      listOpenIssues: async () => [{ number: 1, body: "Depends on: #9", labels: [] }],
      getIssueState: async () => "closed",
      labelReady: async () => {},
    });
    expect(promoted).toEqual([]);
  });

  it("stale-in-progress carries on past an issue whose requeue is refused", async () => {
    const stale = (number) => ({ number, updatedAt: "2026-01-01T00:00:00Z", labels: [] });
    const result = await runStaleInProgress({
      issues: [stale(1), stale(2)],
      listOpenPrs: async () => [],
      toReady: async (n) => {
        if (n === 1) throw new Error("held");
      },
      toHasPr: async () => {},
      now: Date.parse("2026-12-26T00:00:00Z"),
      staleMs: 1000,
    });
    expect(result.ready).toBe(1);
  });
});

describe("repository wiring (#14076)", () => {
  const read = (path) => readFileSync(join(ROOT, path), "utf8");

  it("no issue template hands an outsider a work or approval label", () => {
    const dir = ".github/ISSUE_TEMPLATE";
    for (const name of readdirSync(join(ROOT, dir))) {
      const labels = read(`${dir}/${name}`).match(/^labels:.*$/m)?.[0] ?? "";
      expect(labels, name).not.toMatch(/"(ready|in-progress|maintainer-approved)"/);
    }
  });

  it("runs the gate on every issue event that can queue or rewrite an issue", () => {
    const workflow = read(".github/workflows/issue-author-gate.yml");
    expect(workflow).toContain("types: [opened, reopened, edited, labeled]");
    expect(workflow).toContain("node scripts/issue-author-trust.mjs gate");
  });

  it("promotes through the gated transition command, not a raw label edit", () => {
    const workflow = read(".github/workflows/scheduled-issue-completion.yml");
    expect(workflow).toContain("issue transition <N> --to ready");
    expect(workflow).not.toContain("--add-label ready");
  });

  it("tells each drain prompt that claims existing issues to run the check", () => {
    for (const path of [
      ".claude/implement-queue.md",
      "docs/routines/mbe-daily-issue.md",
      "docs/routines/mbe-feature-drain.md",
      "docs/routines/fix-protocol.md",
    ]) {
      expect(read(path), path).toContain("issue-author-trust.mjs check");
    }
  });
});

describe("issue-author-trust entry point", () => {
  it("still checks, and holds, when run through a symlink", () => {
    const dir = mkdtempSync(join(tmpdir(), "author-trust-"));
    const link = join(dir, "check.mjs");
    symlinkSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../issue-author-trust.mjs"),
      link
    );
    // An empty PATH means no `gh`, so the lookup fails and the issue is held.
    const run = spawnSync(process.execPath, [link, "check", "1"], {
      encoding: "utf8",
      env: { PATH: dir },
    });
    rmSync(dir, { recursive: true, force: true });

    expect(run.stdout).toContain("#1 held");
    expect(run.status).toBe(1);
  });
});
