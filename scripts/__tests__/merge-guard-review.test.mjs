// #11232: merge-guard refuses agent-authored, non-fast-path PRs that carry no
// passing review verdict.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decideMerge, evaluateMergeGuard } from "../merge-guard.mjs";
import { findReviewVerdict, isAgentAuthoredPr } from "../lib/merge-review-evidence.mjs";
import { isFastPathDiff } from "../fast-path-decision.mjs";

const SHA = "a".repeat(40);
const OLD_SHA = "b".repeat(40);
const GREEN = { state: "green", reason: "CI Gate succeeded" };
const BASE = { gate: GREEN, labels: ["tier:standard"], headSha: SHA, gateSha: SHA };

const comment = (body, { association = "OWNER", at = "2026-12-09T00:00:00Z" } = {}) => ({
  body,
  author_association: association,
  created_at: at,
});

const PASS = "reviewer-verdict: pass (score 8, threshold 7)";
const FLAG = "reviewer-verdict: flag (score 5, threshold 7)";

describe("decideMerge review evidence", () => {
  it("refuses an agent-authored, non-fast-path PR with no passing verdict", () => {
    const d = decideMerge({ ...BASE, agentAuthored: true, fastPath: false, verdict: null });
    expect(d.allow).toBe(false);
  });

  it("says how to get a verdict, naming both marker forms and the head SHA", () => {
    const d = decideMerge({ ...BASE, agentAuthored: true, fastPath: false, verdict: null });
    expect(d.reason).toContain("reviewer-verdict: pass (score <N>, threshold 7)");
    expect(d.reason).toContain(`reviewed-merge: ${SHA} PASS <score>/10`);
    expect(d.reason).toContain("reviewer");
  });

  it("refuses when the latest verdict is failing", () => {
    const d = decideMerge({ ...BASE, agentAuthored: true, fastPath: false, verdict: "flag" });
    expect(d.allow).toBe(false);
  });

  it("allows with a passing verdict", () => {
    const d = decideMerge({ ...BASE, agentAuthored: true, fastPath: false, verdict: "pass" });
    expect(d.allow).toBe(true);
  });

  it("allows a fast-path agent PR without a verdict", () => {
    const d = decideMerge({ ...BASE, agentAuthored: true, fastPath: true, verdict: null });
    expect(d.allow).toBe(true);
  });

  it("allows a human PR without a verdict, as before", () => {
    const d = decideMerge({ ...BASE, agentAuthored: false, fastPath: false, verdict: null });
    expect(d.allow).toBe(true);
  });
});

describe("findReviewVerdict", () => {
  const find = (comments) => findReviewVerdict(comments, SHA);

  it.each([PASS, `reviewed-merge: ${SHA} PASS 9/10`, `${PASS}\n\nfindings below`])(
    "counts %s",
    (body) => {
      expect(find([comment(body)])).toBe("pass");
    }
  );

  it.each([FLAG, "reviewer-verdict: error (wrong argument count)"])("fails on %s", (body) => {
    expect(find([comment(body)])).toBe("flag");
  });

  it("fails a reviewed-merge score below 7", () => {
    expect(find([comment(`reviewed-merge: ${SHA} PASS 6/10`)])).toBe("flag");
  });

  it("ignores a reviewed-merge verdict for a stale SHA", () => {
    expect(find([comment(`reviewed-merge: ${OLD_SHA} PASS 9/10`)])).toBeNull();
  });

  it("ignores a reviewer-verdict that names a stale SHA", () => {
    expect(find([comment("reviewer-verdict: pass (score 8) at bbbbbbbbb")])).toBeNull();
    expect(find([comment("reviewer-verdict: pass (score 8) at aaaaaaaaa")])).toBe("pass");
  });

  it("does not count `PASS fast-path` as a review", () => {
    expect(find([comment(`reviewed-merge: ${SHA} PASS fast-path`)])).toBeNull();
  });

  it("only counts the first line", () => {
    expect(find([comment(`Post this line:\n${PASS}`)])).toBeNull();
  });

  it.each(["NONE", "CONTRIBUTOR", "COLLABORATOR"])("ignores a %s comment", (association) => {
    expect(find([comment(PASS, { association })])).toBeNull();
  });

  it("trusts github-actions[bot] verdicts (PASS and FLAG) even with author_association NONE", () => {
    const bot = (body, at = "2026-12-09T01:00:00Z") => ({
      body,
      user: { login: "github-actions[bot]" },
      author_association: "NONE",
      created_at: at,
    });
    expect(find([bot(`reviewed-merge: ${SHA} PASS 8/10`)])).toBe("pass");
    expect(find([bot(`reviewer-verdict: flag (score 5, threshold 7) at ${SHA}`)])).toBe("flag");
    expect(
      find([
        {
          body: `reviewed-merge: ${SHA} PASS 9/10`,
          user: { login: "dependabot[bot]" },
          author_association: "NONE",
          created_at: "2026-12-09T01:00:00Z",
        },
      ])
    ).toBeNull();
  });

  it("takes the latest verdict by time, in either direction", () => {
    const early = "2026-12-09T01:00:00Z";
    const late = "2026-12-09T02:00:00Z";
    expect(find([comment(FLAG, { at: late }), comment(PASS, { at: early })])).toBe("flag");
    expect(find([comment(FLAG, { at: early }), comment(PASS, { at: late })])).toBe("pass");
  });
});

// #11661: verdict freshness, score and flag handling.
describe("findReviewVerdict freshness and flags (#11661)", () => {
  const find = (comments) => findReviewVerdict(comments, SHA);
  const one = (body) => find([comment(body)]);
  const early = "2026-12-09T01:00:00Z";
  const late = "2026-12-09T02:00:00Z";
  const line = "reviewer-verdict: pass (score 8, threshold 7)";

  it.each([
    `${line}. Scored on bbbbbbbbb; its finding is fixed in a later commit.`,
    `${line} — head bbbbbbbbb`,
    `${line} at head bbbbbbbbb; CI Gate green.`,
    `${line}. Judged \`bbbbbbbbb\`.`,
    `${line}. Re-review of head ${OLD_SHA}: delta only.`,
    `${line} (_BBBBBBBBB_)`,
    `${line} at aaaaaaaaa, after an earlier flag at bbbbbbbbb`,
    "reviewer-verdict: PASS 8/10 on head bbbbbbbbb.",
  ])("does not pass a line naming a non-head SHA: %s", (body) => {
    expect(one(body)).toBeNull();
  });

  it.each([
    `${line} at aaaaaaaaa`,
    `${line} at ${SHA}; CI Gate green.`,
    `${line} at head aaaaaaaaa; both findings fixed in aaaaaaaaa`,
    "reviewer-verdict: PASS 8/10 on head aaaaaaaaa.",
    "reviewer-verdict: pass (score 9/10, threshold 7)",
    `${line}. Held: tier:sensitive. #10213 added 3 of 4.`,
  ])("still passes %s", (body) => {
    expect(one(body)).toBe("pass");
  });

  it.each([
    "reviewer-verdict: pass (score 3, threshold 7)",
    "reviewer-verdict: pass (score 6.5, threshold 7)",
    "reviewer-verdict: pass (score 3/10, threshold 7)",
    "reviewer-verdict: pass 3/10",
  ])("does not pass a score below 7: %s", (body) => {
    expect(one(body)).toBe("flag");
  });

  it.each([
    "reviewer-verdict: FLAG",
    "reviewer-verdict: Flag (score 5, threshold 7) at aaaaaaaaa",
    "reviewer-verdict: flag (score 5, threshold 7). Regressed by bbbbbbbbb.",
    "reviewer-verdict: flag (score 5) at aaaaaaaaa, the pass was at bbbbbbbbb",
    "reviewer-verdict: flag (score 5, threshold 7). Regression introduced at bbbbbbbbb.",
    "reviewer-verdict: flag (score 5, threshold 7). The job times out at 10000000 ms.",
    "reviewer-verdict: pass (score 3, threshold 7). Regression introduced at bbbbbbbbb.",
    `reviewed-merge: ${SHA} FLAG`,
    `reviewed-merge: ${SHA} FLAG 5/10`,
  ])("a later %s overrides an older pass", (body) => {
    expect(find([comment(PASS, { at: early }), comment(body, { at: late })])).toBe("flag");
  });

  it.each([
    "reviewer-verdict: FLAG (score 5, threshold 7) at bbbbbbbbb",
    "reviewer-verdict: flag (score 5, threshold 7) at head bbbbbbbbb",
    "reviewer-verdict: flag 5/10 at bbbbbbbbb",
    "reviewer-verdict: flag at bbbbbbbbb",
    `reviewed-merge: ${OLD_SHA} FLAG`,
  ])("a later flag about another head does not: %s", (body) => {
    expect(find([comment(PASS, { at: early }), comment(body, { at: late })])).toBe("pass");
  });
});

describe("recommended verdict line includes the head SHA (#11661)", () => {
  it("in the refusal message, and the line it recommends passes", () => {
    const { reason } = decideMerge({ ...BASE, agentAuthored: true, fastPath: false });
    const line = `reviewer-verdict: pass (score <N>, threshold 7) at ${SHA}`;
    expect(reason).toContain(line);
    expect(reason).toContain("must name no other SHA");
    expect(findReviewVerdict([comment(line.replace("<N>", "8"))], SHA)).toBe("pass");
  });

  it.each([
    "docs/routines/fix-protocol.md",
    "docs/routines/mbe-daily-issue.md",
    "docs/routines/mbe-feature-drain.md",
    "docs/routines/mbe-prune.md",
    ".claude/skills/ship-pr/SKILL.md",
    ".claude/skills/ci-monitor/SKILL.md",
    ".claude/implement-queue.md",
  ])("in %s", (file) => {
    const text = readFileSync(resolve(import.meta.dirname, "../..", file), "utf8");
    const templates = text.match(/reviewer-verdict: [^`"\n]*\(score <[^`"\n]*/g) ?? [];
    expect(templates.length).toBeGreaterThan(0);
    for (const template of templates) {
      expect(template).toMatch(/\(score <N>, threshold 7\) at <head SHA>$/);
    }
  });
});

describe("isAgentAuthoredPr", () => {
  const pr = (over = {}) => ({
    headRefName: "feat/x",
    labels: [],
    author: "mattbutlerengineering",
    body: "A change.",
    ...over,
  });

  it.each([
    ["agent-authored label", { labels: ["agent-authored"] }],
    ["worker branch", { headRefName: "worktree-agent-abc" }],
    ["Claude Code footer", { body: "x\n🤖 Generated with [Claude Code](https://claude.com)" }],
    ["cloud session link", { body: "_Generated by https://claude.ai/code/session_1_" }],
    ["Cursor body", { body: "<!-- CURSOR_AGENT_PR_BODY_BEGIN -->" }],
    ["automation marker", { body: "x\n<!-- mbe-automation -->" }],
  ])("detects %s", (_name, over) => {
    expect(isAgentAuthoredPr(pr(over), [])).toBe(true);
  });

  it("detects a Claude commit trailer", () => {
    const messages = ["fix: x\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"];
    expect(isAgentAuthoredPr(pr(), messages)).toBe(true);
  });

  it("treats a plain PR as human", () => {
    expect(isAgentAuthoredPr(pr(), ["fix: by hand"])).toBe(false);
    expect(isAgentAuthoredPr(pr({ body: null }), [])).toBe(false);
  });

  it.each([
    { headRefName: "metrics/x" },
    { headRefName: "automation/visual-baseline-regen/gen" },
    { author: "dependabot[bot]" },
  ])("leaves bookkeeping PRs alone (%o)", (over) => {
    expect(isAgentAuthoredPr(pr({ ...over, labels: ["agent-authored"] }), [])).toBe(false);
  });
});

describe("isFastPathDiff (the existing classifier)", () => {
  const classifier = {
    qualifiesForLowRiskFastPath: (files) => files.every((f) => f.endsWith(".md")),
    reviewersForDiff: () => [],
  };
  const deps = {
    loadSourceClassifier: async () => classifier,
    getFreshness: vi.fn(() => ({ trusted: true })),
    loadClassifier: vi.fn(async () => null),
  };

  it("follows the source classifier without building the dist", async () => {
    expect(await isFastPathDiff(["README.md"], [], deps)).toBe(true);
    expect(await isFastPathDiff(["src/a.ts"], [], deps)).toBe(false);
    expect(deps.getFreshness).not.toHaveBeenCalled();
  });

  it("falls back to the fresh dist when the source cannot load", async () => {
    const dist = {
      ...deps,
      loadSourceClassifier: async () => null,
      loadClassifier: async () => classifier,
    };
    expect(await isFastPathDiff(["README.md"], [], dist)).toBe(true);
  });

  it("fails closed when neither loads", async () => {
    const broken = { ...deps, loadSourceClassifier: async () => null };
    expect(await isFastPathDiff(["README.md"], [], broken)).toBe(false);
  });

  // A real `node` child: vitest would resolve the TypeScript by itself.
  it("loads the repo's classifier source on bare node, with no build", () => {
    const script = `
      import { loadSourceClassifier } from "./scripts/lib/source-classifier.mjs";
      const c = await loadSourceClassifier();
      console.log(JSON.stringify([
        c.qualifiesForLowRiskFastPath(["README.md"]),
        c.qualifiesForLowRiskFastPath(["services/users/src/app.ts"]),
        c.reviewersForDiff(["package.json"]).length > 0,
      ]));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: resolve(import.meta.dirname, "../.."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(JSON.parse(out)).toEqual([true, false, true]);
  });
});

describe("evaluateMergeGuard review evidence", () => {
  const deps = ({ view = {}, comments = [], messages = [], fastPath = false } = {}) => ({
    viewPr: () => ({
      statusCheckRollup: [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }],
      headRefOid: SHA,
      labels: ["tier:standard"],
      headRefName: "worktree-agent-x",
      body: "",
      author: "mattbutlerengineering",
      ...view,
    }),
    fetchCheckRuns: () => [],
    fetchRequiredChecks: () => ({ "Hospitality E2E": "success", actionlint: "success" }),
    fetchComments: vi.fn(() => comments),
    fetchCommitMessages: vi.fn(() => messages),
    fetchFiles: vi.fn(() => ["src/a.ts"]),
    isFastPath: vi.fn(async () => fastPath),
  });

  it("refuses an agent PR with no verdict", async () => {
    const d = await evaluateMergeGuard("1", deps());
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("verdict");
  });

  it("allows with a verdict and skips the classifier", async () => {
    const d = deps({ comments: [comment(PASS)] });
    expect((await evaluateMergeGuard("1", d)).allow).toBe(true);
    expect(d.isFastPath).not.toHaveBeenCalled();
  });

  it("allows a fast-path agent PR", async () => {
    const d = deps({ fastPath: true });
    expect((await evaluateMergeGuard("1", d)).allow).toBe(true);
    expect(d.isFastPath).toHaveBeenCalledWith(["src/a.ts"], ["tier:standard"]);
  });

  it("allows a human PR without reading comments or classifying", async () => {
    const d = deps({ view: { headRefName: "feat/x" } });
    expect((await evaluateMergeGuard("1", d)).allow).toBe(true);
    expect(d.fetchComments).not.toHaveBeenCalled();
    expect(d.isFastPath).not.toHaveBeenCalled();
  });

  it("does not fetch review facts when the gate already refuses", async () => {
    const d = deps({ view: { labels: [] } });
    expect((await evaluateMergeGuard("1", d)).allow).toBe(false);
    expect(d.fetchCommitMessages).not.toHaveBeenCalled();
  });
});
