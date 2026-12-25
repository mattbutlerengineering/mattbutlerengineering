import { describe, it, expect } from "vitest";
import {
  parseReviewerVerdict,
  ciGateFirstPass,
  fetchPrFacts,
} from "../lib/queue-telemetry-github-source.mjs";

// Real comment bodies captured from merged agent PRs #6669 and #6670.
const PASS_6669 =
  "Review gate (inline): **PASS 9/10** — filter restricts denominator to success/failure; all 3 ACs covered by tests; zero-outcome path abstains (confidence: skip).";
const PASS_6670 =
  'Review gate (inline): **PASS 9/10**. Verified live: `gh issue view <closed-not-planned> --json state,stateReason` → `{"state":"CLOSED","stateReason":"NOT_PLANNED"}`, matching classifyIssueState. Circuit-breaker/synthetic-monitoring deps untouched.';
// No FLAG comment could be captured from the repo; same format, FLAG token.
const FLAG = "Review gate (inline): **FLAG 4/10** — missing test for the abstain path.";

describe("parseReviewerVerdict", () => {
  it("parses PASS from real captured bodies", () => {
    expect(parseReviewerVerdict([PASS_6669])).toBe("pass");
    expect(parseReviewerVerdict([PASS_6670])).toBe("pass");
  });
  it("parses FLAG and is case-insensitive", () => {
    expect(parseReviewerVerdict([FLAG])).toBe("flag");
    expect(parseReviewerVerdict(["review gate: **pass 8/10**"])).toBe("pass");
  });
  it("returns null when no verdict exists, including 'tests PASS' text", () => {
    expect(parseReviewerVerdict(["LGTM", "all tests PASS", "**PASS** locally"])).toBeNull();
    expect(parseReviewerVerdict([])).toBeNull();
  });
  it("last verdict wins", () => {
    expect(parseReviewerVerdict([FLAG, "noise", PASS_6669])).toBe("pass");
    expect(parseReviewerVerdict([PASS_6669, FLAG])).toBe("flag");
  });

  // #9308: the formats the pipeline really posts. Bodies captured verbatim from
  // merged PRs #8917 (verdict hook, pass), #8861 (verdict hook, flag) and #9162
  // (merge-queue reviewed-merge job). Nothing has posted the "Review gate" form since #6670.
  const HOOK_PASS_8917 =
    "reviewer-verdict: pass (score 8, threshold 7)\n\nImplement-queue gate for #8915: CI Gate green, no hold labels, no gate-path files (6 files, count matches `changed_files`), no specialist matched (`fast-path-decision.mjs`: full review).";
  const HOOK_FLAG_8861 =
    "reviewer-verdict: flag (score 5) at 53629c434, single issue resolved in 2fb4316eb\n\nThe one issue: `scripts/__tests__/ui-quality-routes.test.mjs:111` pinned `book/:venueSlug` source_files to two entries.";
  const REVIEWED_MERGE_9162 =
    "reviewed-merge: 2e463385ce2131ddc28415cc7137214b7231a1f9 PASS 9/10\n\nReviewer verdict: memoization correct (GuestRow/MobileGuestCard memo'd, boolean isSelected, stable handler; GuestsPage passes stable setState).";

  it("parses the verdict hook's `reviewer-verdict:` line (#9308)", () => {
    expect(parseReviewerVerdict([HOOK_PASS_8917])).toBe("pass");
    expect(parseReviewerVerdict([HOOK_FLAG_8861])).toBe("flag");
  });
  it("parses a scored `reviewed-merge:` verdict as pass (#9308)", () => {
    expect(parseReviewerVerdict([REVIEWED_MERGE_9162])).toBe("pass");
  });
  it("does not count a fast-path merge, a hook error or a quoted format as a review (#9308)", () => {
    expect(
      parseReviewerVerdict([
        "reviewed-merge: 2e463385ce2131ddc28415cc7137214b7231a1f9 PASS fast-path",
        "reviewer-verdict: error (wrong argument count)",
        "Post the line `reviewer-verdict: pass (score 8, threshold 7)` before merging.",
      ])
    ).toBeNull();
  });
  it("last verdict wins across formats (#9308)", () => {
    expect(parseReviewerVerdict([HOOK_FLAG_8861, REVIEWED_MERGE_9162])).toBe("pass");
    expect(parseReviewerVerdict([HOOK_PASS_8917, FLAG])).toBe("flag");
  });
});

describe("ciGateFirstPass", () => {
  // Real shapes: PR #6669's first SHA a2156933 had CI Gate failure (check run + status).
  it("is false for the failed first SHA of #6669", () => {
    expect(
      ciGateFirstPass({
        checkRuns: [{ name: "CI Gate", status: "completed", conclusion: "failure" }],
        statuses: [{ context: "CI Gate", state: "failure" }],
      })
    ).toBe(false);
  });
  it("is true on success from either source", () => {
    expect(
      ciGateFirstPass({
        checkRuns: [{ name: "CI Gate", status: "completed", conclusion: "success" }],
      })
    ).toBe(true);
    expect(ciGateFirstPass({ statuses: [{ context: "CI Gate", state: "success" }] })).toBe(true);
  });
  it("is null when neither source has CI Gate", () => {
    expect(
      ciGateFirstPass({ checkRuns: [{ name: "lint", conclusion: "failure" }], statuses: [] })
    ).toBeNull();
    expect(ciGateFirstPass({})).toBeNull();
  });
});

describe("fetchPrFacts", () => {
  const makeApi = (overrides = {}) => {
    const calls = [];
    const routes = {
      "/pulls/7": { state: "closed", merged_at: "2026-10-15T04:59:25Z", commits: 2 },
      "/pulls/7/commits": [{ sha: "first" }, { sha: "later" }],
      "/commits/first/check-runs": {
        check_runs: [{ name: "CI Gate", status: "completed", conclusion: "failure" }],
      },
      "/commits/first/statuses": [],
      "/commits/later/check-runs": {
        check_runs: [{ name: "CI Gate", status: "completed", conclusion: "success" }],
      },
      "/issues/7/comments": [{ body: PASS_6669 }],
      ...overrides,
    };
    const ghApi = (path) => {
      calls.push(path);
      const key = Object.keys(routes).find((k) => path.split("?")[0].endsWith(k));
      if (!key) throw new Error(`unexpected ${path}`);
      return routes[key];
    };
    return { ghApi, calls };
  };

  it("returns normalized facts and reads only the first SHA", async () => {
    const { ghApi, calls } = makeApi();
    expect(await fetchPrFacts(7, { ghApi })).toEqual({
      state: "MERGED",
      mergedAt: "2026-10-15T04:59:25Z",
      commitCount: 2,
      ciGateFirstPass: false,
      reviewerVerdict: "pass",
    });
    expect(calls.some((p) => p.includes("/commits/later/"))).toBe(false);
  });

  // #12602: no verdict comment + low-risk files = merged on the fast path.
  const lowRisk = { qualifiesForLowRiskFastPath: () => true, reviewersForDiff: () => [] };
  const noVerdict = (extra = {}) =>
    makeApi({
      "/issues/7/comments": [{ body: "codecov report" }],
      "/pulls/7/files": [{ filename: "docs/a.md" }],
      ...extra,
    });

  it("flags fastPath for a merged PR with no verdict and a low-risk diff (#12602)", async () => {
    const { ghApi } = noVerdict();
    const facts = await fetchPrFacts(7, { ghApi, classifier: lowRisk });
    expect(facts.fastPath).toBe(true);
    expect(facts.reviewerVerdict).toBeNull();
  });

  it("does not flag fastPath when the classifier says the diff is not low risk", async () => {
    const { ghApi } = noVerdict();
    const risky = { ...lowRisk, qualifiesForLowRiskFastPath: () => false };
    expect((await fetchPrFacts(7, { ghApi, classifier: risky })).fastPath).toBeUndefined();
  });

  it("fails closed without a classifier or when the file list may be truncated", async () => {
    const { ghApi } = noVerdict();
    expect((await fetchPrFacts(7, { ghApi, classifier: null })).fastPath).toBeUndefined();
    const many = noVerdict({
      "/pulls/7/files": Array.from({ length: 100 }, (_, i) => ({ filename: `docs/${i}.md` })),
    });
    expect(
      (await fetchPrFacts(7, { ghApi: many.ghApi, classifier: lowRisk })).fastPath
    ).toBeUndefined();
  });

  it("uses only REST paths", async () => {
    const { ghApi, calls } = makeApi();
    await fetchPrFacts(7, { ghApi });
    expect(calls.length).toBeGreaterThan(0);
    for (const p of calls) expect(p.startsWith("repos/")).toBe(true);
  });

  it("normalizes OPEN and CLOSED", async () => {
    expect(
      (await fetchPrFacts(7, makeApi({ "/pulls/7": { state: "open", merged_at: null } }))).state
    ).toBe("OPEN");
    expect(
      (await fetchPrFacts(7, makeApi({ "/pulls/7": { state: "closed", merged_at: null } }))).state
    ).toBe("CLOSED");
  });

  it("returns { error } instead of throwing, mapping 404 to pr-not-found", async () => {
    expect(
      await fetchPrFacts(7, {
        ghApi: () => {
          throw new Error("boom");
        },
      })
    ).toEqual({ error: "boom" });
    expect(
      await fetchPrFacts(7, {
        ghApi: () => {
          throw new Error("gh: Not Found (HTTP 404)");
        },
      })
    ).toEqual({ error: "pr-not-found" });
  });
});
