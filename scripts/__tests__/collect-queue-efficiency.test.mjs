import { describe, it, expect, vi } from "vitest";
import {
  GhAuthError,
  GhGraphqlUnavailableError,
  GhRateLimitError,
  MissingGithubTokenError,
} from "@mbe/gh-client";
import {
  buildReviewCoverageTrail,
  collectQueueEfficiency,
  reviewCoverage,
  defaultReadPrs,
  fetchCommitsBatched,
  readMergedAiPrsPaged,
} from "../collect-queue-efficiency.mjs";

const TEST_NOW = new Date("2026-06-27T12:00:00Z");

function isoAgo(days) {
  return new Date(+TEST_NOW - days * 24 * 60 * 60 * 1000).toISOString();
}

function dayStrAgo(days) {
  return new Date(+TEST_NOW - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function makePr(opts = {}) {
  return {
    number: opts.number ?? 1,
    state: opts.state ?? "MERGED",
    // Default matches the actual worktree branch pattern (worktree-agent-*)
    headRefName: opts.headRefName ?? "worktree-agent-abc123",
    createdAt: opts.createdAt ?? isoAgo(3),
    // Use 'in' check so callers can explicitly pass null to test the null-mergedAt path.
    mergedAt: "mergedAt" in opts ? opts.mergedAt : isoAgo(2),
    closedAt: "closedAt" in opts ? opts.closedAt : "mergedAt" in opts ? opts.mergedAt : isoAgo(2),
    labels: opts.labels ?? [{ name: "agent-authored" }, { name: "ci-fix" }],
    commitCount: opts.commitCount ?? 1,
    additions: opts.additions ?? 50,
    deletions: opts.deletions ?? 20,
    // Default always names a closing issue so existing fixtures stay inside
    // review_coverage's denominator unless a test opts out (#10536).
    body: opts.body ?? `Closes #${opts.number ?? 1}`,
  };
}

function makeCcusage(daysAgo, totalCost) {
  return { period: dayStrAgo(daysAgo), totalCost };
}

/** A raw commit as returned by `gh pr list --json commits` (messageHeadline only needed here). */
function makeCommit(messageHeadline) {
  return { messageHeadline };
}

/**
 * A PR fixture carrying a raw `commits` array, matching what defaultReadPrs
 * actually produces: commitCount mirrors commits.length (the pre-#5746 raw
 * count), so a test against this fixture only passes once the effective,
 * filtered count — not the raw one — drives first-pass scoring (#5746).
 */
function makePrWithCommits(opts, commitMessages) {
  return {
    ...makePr({ commitCount: commitMessages.length, ...opts }),
    commits: commitMessages.map(makeCommit),
  };
}

// ── Fixture sets ────────────────────────────────────────

/** 3 AI PRs merged in current 7-day window — clean first-pass scenario */
const CLEAN_PRS = [
  makePr({ number: 1, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
  makePr({ number: 2, commitCount: 1, createdAt: isoAgo(5), mergedAt: isoAgo(4) }),
  makePr({ number: 3, commitCount: 2, createdAt: isoAgo(6), mergedAt: isoAgo(5) }),
];

/** Same 3 AI PRs but also with prior-week PRs to build a baseline */
const PRS_WITH_HISTORY = [
  ...CLEAN_PRS,
  // week 2 (8–14 days ago)
  makePr({ number: 10, commitCount: 1, createdAt: isoAgo(13), mergedAt: isoAgo(10) }),
  makePr({ number: 11, commitCount: 1, createdAt: isoAgo(12), mergedAt: isoAgo(11) }),
  // week 3 (15–21 days ago)
  makePr({ number: 20, commitCount: 1, createdAt: isoAgo(19), mergedAt: isoAgo(17) }),
];

/** Non-AI PRs (no agent-authored/has-pr label, no worktree-agent- branch) */
const HUMAN_PRS = [
  {
    number: 50,
    state: "MERGED",
    headRefName: "feature/my-human-pr",
    createdAt: isoAgo(3),
    mergedAt: isoAgo(2),
    closedAt: isoAgo(2),
    labels: [{ name: "feature" }],
    commitCount: 1,
    additions: 100,
    deletions: 50,
  },
];

const CLEAN_CCUSAGE = {
  daily: [makeCcusage(0, 3.0), makeCcusage(1, 4.0), makeCcusage(3, 3.0)],
};

const NO_CCUSAGE = () => null;

// ── Tests ───────────────────────────────────────────────

describe("collectQueueEfficiency", () => {
  it("returns available:false with reason no_data_in_range when readPrs returns null", () => {
    const result = collectQueueEfficiency(() => null, NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
    expect(result.reason).toBe("no_data_in_range");
  });

  it("returns available:false with reason no_data_in_range when readPrs returns empty array", () => {
    const result = collectQueueEfficiency(() => [], NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
    expect(result.reason).toBe("no_data_in_range");
  });

  it("returns available:false when readPrs throws, with a classified reason and the raw error message", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new Error("gh not found");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("query_error");
    expect(result.error).toBe("gh not found");
  });

  it("returns available:false with reason no_data_in_range when all PRs are non-AI (no agent-authored/has-pr label, no worktree-agent- branch)", () => {
    const result = collectQueueEfficiency(() => HUMAN_PRS, NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
    expect(result.reason).toBe("no_data_in_range");
  });

  it("returns available:false with reason no_data_in_range when merged AI PRs exist but none in current 7-day window", () => {
    const oldPrs = [
      makePr({ number: 1, mergedAt: isoAgo(15) }), // 15 days ago — outside window
    ];
    const result = collectQueueEfficiency(() => oldPrs, NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
    expect(result.reason).toBe("no_data_in_range");
  });

  it("returns available:true with composite + sub_metrics for current window", () => {
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);

    expect(result.available).toBe(true);
    expect(typeof result.composite).toBe("number");
    expect(result.composite).toBeGreaterThanOrEqual(0);
    expect(result.composite).toBeLessThanOrEqual(1);
    expect(result.sub_metrics).toBeDefined();
    expect(result.sub_metrics.issues_merged).toBe(3);
  });

  it("computes first_pass_success_rate as fraction of PRs with commitCount <= 2", () => {
    // 2 of 3 PRs have commitCount <= 2 (PRs 1,2 have 1; PR 3 has 2 ← qualifies)
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);
    // All 3 have commitCount <= 2 (1, 1, 2)
    expect(result.sub_metrics.first_pass_success_rate).toBe(1.0);
  });

  // ── #5746: housekeeping/merge commits must not count as rework ──────────

  it("scores a PR whose extra commits are all housekeeping (llms regen + antipattern baseline) as first-pass", () => {
    const pr = makePrWithCommits({ number: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }, [
      "fix(reservations): the real code change",
      "chore: accept AI antipattern baseline increases from the sweep",
      "chore: regenerate root llms.txt after review fixes",
    ]);

    const result = collectQueueEfficiency(() => [pr], NO_CCUSAGE, TEST_NOW);
    expect(result.sub_metrics.first_pass_success_rate).toBe(1.0);
  });

  it("scores a PR whose extra commit is a merge-from-main as first-pass (merge commits excluded)", () => {
    const pr = makePrWithCommits({ number: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }, [
      "fix(reservations): the real code change",
      "chore(metrics): progress-tracker 2026-09-23",
      "Merge remote-tracking branch 'origin/main' into worktree-agent-abc123",
    ]);

    const result = collectQueueEfficiency(() => [pr], NO_CCUSAGE, TEST_NOW);
    expect(result.sub_metrics.first_pass_success_rate).toBe(1.0);
  });

  it("still scores real multi-round review rework as NOT first-pass after excluding housekeeping/merge commits", () => {
    const pr = makePrWithCommits({ number: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }, [
      "test(reservations): add the route-sweep suite",
      "fix(ci): build workspace deps before the suite runs",
      "fix(reservations): verify the tripwire actually fired",
      "chore: accept AI antipattern baseline increases",
      "chore: regenerate root llms.txt after review fixes",
    ]);

    const result = collectQueueEfficiency(() => [pr], NO_CCUSAGE, TEST_NOW);
    // 5 raw commits − 2 housekeeping = 3 real commits, still > 2 → not first-pass.
    expect(result.sub_metrics.first_pass_success_rate).toBe(0);
  });

  it("computes median_time_to_merge_hours from createdAt → mergedAt", () => {
    // PR1: merged 3d ago, created 4d ago → 24h
    // PR2: merged 4d ago, created 5d ago → 24h
    // PR3: merged 5d ago, created 6d ago → 24h
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);
    expect(result.sub_metrics.median_time_to_merge_hours).toBeCloseTo(24, 1);
  });

  it("computes cost_per_issue_usd as ccusage spend / issues merged", () => {
    // 3+4+3 = 10 USD, 3 issues → $3.333
    const result = collectQueueEfficiency(
      () => CLEAN_PRS,
      () => CLEAN_CCUSAGE,
      TEST_NOW
    );
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(10 / 3, 2);
  });

  it("reports cost as unknown (null), never $0, when ccusage reader returns null (#6941)", () => {
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);
    expect(result.sub_metrics.cost_per_issue_usd).toBeNull();
    expect(result.sub_metrics.cost_coverage_n).toBe(0);
    expect(Number.isFinite(result.composite)).toBe(true);
  });

  it("reports cost as unknown (null) when ccusage reader throws", () => {
    const result = collectQueueEfficiency(
      () => CLEAN_PRS,
      () => {
        throw new Error("ccusage not found");
      },
      TEST_NOW
    );
    expect(result.available).toBe(true);
    expect(result.sub_metrics.cost_per_issue_usd).toBeNull();
  });

  it("returns baseline:null when no prior-week data is available", () => {
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);
    expect(result.baseline).toBeNull();
    expect(result.regressions).toEqual([]);
  });

  it("computes baseline from prior weeks when history is available", () => {
    const result = collectQueueEfficiency(() => PRS_WITH_HISTORY, NO_CCUSAGE, TEST_NOW);

    expect(result.baseline).not.toBeNull();
    expect(result.baseline.weeks_sampled).toBeGreaterThanOrEqual(1);
    expect(typeof result.baseline.composite_median).toBe("number");
    expect(typeof result.baseline.fps_median).toBe("number");
    expect(typeof result.baseline.ttm_median).toBe("number");
  });

  it("detects composite regression when current score drops below baseline band", () => {
    // Use regression PRs (30–32) which have 4-6 commits each, all in current window
    // BUT we need to keep prior-week PRs separate in the fixture
    // The PRs_WITH_HISTORY current window is PRs 1,2,3 (good fps)
    // Let's build a custom fixture: prior weeks have good fps, current week has bad fps
    const priorWeekPrs = [
      makePr({ number: 10, commitCount: 1, createdAt: isoAgo(13), mergedAt: isoAgo(10) }),
      makePr({ number: 11, commitCount: 1, createdAt: isoAgo(12), mergedAt: isoAgo(11) }),
      makePr({ number: 20, commitCount: 1, createdAt: isoAgo(19), mergedAt: isoAgo(17) }),
      makePr({ number: 21, commitCount: 1, createdAt: isoAgo(18), mergedAt: isoAgo(16) }),
    ];
    const badCurrentPrs = [
      makePr({ number: 30, commitCount: 8, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
      makePr({ number: 31, commitCount: 9, createdAt: isoAgo(5), mergedAt: isoAgo(4) }),
      makePr({ number: 32, commitCount: 7, createdAt: isoAgo(6), mergedAt: isoAgo(5) }),
    ];

    const result = collectQueueEfficiency(
      () => [...priorWeekPrs, ...badCurrentPrs],
      NO_CCUSAGE,
      TEST_NOW
    );

    expect(result.available).toBe(true);
    expect(result.regressions.length).toBeGreaterThan(0);

    const compositeRegression = result.regressions.find((r) => r.metric === "composite");
    if (compositeRegression) {
      expect(compositeRegression.sensor).toBe("queueEfficiency");
      expect(compositeRegression.delta).toBeLessThan(0);
      expect(["high", "medium"]).toContain(compositeRegression.severity);
    }
  });

  it("does NOT flag a regression when metrics are within the band", () => {
    // Both prior weeks and current week have identical good PRs
    const uniformPrs = [
      makePr({ number: 1, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
      makePr({ number: 10, commitCount: 1, createdAt: isoAgo(11), mergedAt: isoAgo(10) }),
      makePr({ number: 20, commitCount: 1, createdAt: isoAgo(18), mergedAt: isoAgo(17) }),
    ];

    const result = collectQueueEfficiency(() => uniformPrs, NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(true);
    expect(result.regressions).toEqual([]);
  });

  it("builds distribution keyed by size tier from size: label", () => {
    const sizedPrs = [
      makePr({
        number: 1,
        labels: [{ name: "has-pr" }, { name: "size:s" }],
        commitCount: 1,
        createdAt: isoAgo(3),
        mergedAt: isoAgo(2),
      }),
      makePr({
        number: 2,
        labels: [{ name: "has-pr" }, { name: "size:l" }],
        commitCount: 2,
        createdAt: isoAgo(4),
        mergedAt: isoAgo(3),
      }),
      makePr({
        number: 3,
        labels: [{ name: "has-pr" }, { name: "size:s" }],
        commitCount: 1,
        createdAt: isoAgo(5),
        mergedAt: isoAgo(4),
      }),
    ];

    const result = collectQueueEfficiency(() => sizedPrs, NO_CCUSAGE, TEST_NOW);

    expect(result.distribution).toBeDefined();
    expect(result.distribution["size:s"]).toBeDefined();
    expect(result.distribution["size:s"].count).toBe(2);
    expect(result.distribution["size:l"]).toBeDefined();
    expect(result.distribution["size:l"].count).toBe(1);
  });

  it("falls back to diff-based size tier when no size: label is present", () => {
    const pr = makePr({
      number: 1,
      labels: [{ name: "has-pr" }],
      additions: 400,
      deletions: 100, // total 500 → size:m (200-499 → m, 500 boundary → l)
    });

    const result = collectQueueEfficiency(() => [pr], NO_CCUSAGE, TEST_NOW);
    expect(result.distribution).toBeDefined();
    // 500 lines total → size:l (>= 500 threshold)
    const tier = Object.keys(result.distribution)[0];
    expect(["size:m", "size:l"]).toContain(tier);
  });

  it("classifies worktree-agent- branch PRs even without agent-authored label", () => {
    const agentPr = makePr({
      number: 1,
      headRefName: "worktree-agent-abc123",
      labels: [{ name: "feature" }], // no agent-authored or has-pr label
    });

    const result = collectQueueEfficiency(() => [agentPr], NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(true);
    expect(result.sub_metrics.issues_merged).toBe(1);
  });

  it("does not classify a has-pr-only PR as AI work (canonical predicate, #5852/#6380)", () => {
    const legacyPr = makePr({
      number: 1,
      headRefName: "feat/some-thing",
      labels: [{ name: "has-pr" }, { name: "feature" }],
    });

    const result = collectQueueEfficiency(() => [legacyPr], NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
  });

  it("excludes PRs with null mergedAt from merged-AI-PR count", () => {
    const openPr = makePr({
      number: 1,
      state: "OPEN",
      mergedAt: null,
    });

    const result = collectQueueEfficiency(() => [openPr], NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(false);
  });
});

// ── Unavailability reason classification (#4044) ────────────────────────────
//
// `available: false` used to be a catch-all — no way to tell "GitHub REST
// rejected our credential" apart from "there was genuinely no PR activity
// this week". Every unavailable path now carries a stable `reason` code so
// downstream consumers (metrics/process-metrics.jsonl via
// buildQueueEfficiencyProcessEntry) can distinguish them instead of hiding
// the failure behind a bare boolean for weeks (#3689 → #4044).

describe("collectQueueEfficiency — unavailability reason classification", () => {
  it("classifies MissingGithubTokenError as gh_binary_absent_no_credential", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new MissingGithubTokenError();
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("gh_binary_absent_no_credential");
  });

  it("classifies GhAuthError as credential_rejected", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new GhAuthError("GET", "/repos/o/r/pulls", 401, "Bad credentials");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("credential_rejected");
  });

  it("makes credential_rejected actionable: names the endpoint status, the env var and the fix (#6312)", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new GhAuthError("GET", "/search/issues", 403, "Resource not accessible");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.error).toMatch(/GITHUB_TOKEN|GH_TOKEN/);
    expect(result.error).toMatch(/api\.github\.com/);
    expect(result.error).toMatch(/403/);
  });

  it("classifies GraphQL unavailability as graphql_unavailable, never credential_rejected (#6039)", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new GhGraphqlUnavailableError(new Error("HTTP 403 (https://api.github.com/graphql)"));
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("graphql_unavailable");
  });

  it("classifies GhRateLimitError as rate_limited", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new GhRateLimitError("GET", "/repos/o/r/pulls", 403, "API rate limit exceeded");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("rate_limited");
  });

  it("classifies a network-error message (status 0) as endpoint_unreachable", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new Error(
          "gh-client REST request failed (network error): GET /repos/o/r/pulls: ECONNREFUSED"
        );
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("endpoint_unreachable");
  });

  it("classifies a SyntaxError (e.g. a proxy returning a non-JSON block page) as endpoint_unreachable", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new SyntaxError("Unexpected token 'T', \"This GitHub\"... is not valid JSON");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("endpoint_unreachable");
  });

  it("classifies any other thrown error as query_error, preserving the raw message via `error`", () => {
    const result = collectQueueEfficiency(
      () => {
        throw new Error("something unexpected");
      },
      NO_CCUSAGE,
      TEST_NOW
    );
    expect(result.available).toBe(false);
    expect(result.reason).toBe("query_error");
    expect(result.error).toBe("something unexpected");
  });

  it("does not set a reason on an available:true result", () => {
    const result = collectQueueEfficiency(() => CLEAN_PRS, NO_CCUSAGE, TEST_NOW);
    expect(result.available).toBe(true);
    expect(result.reason).toBeUndefined();
  });
});

// ── Telemetry precise-cost preference ──────────────────────────────────────

describe("collectQueueEfficiency — telemetry precise-cost preference", () => {
  function makeTelemetryRow(prNumber, costUsd) {
    return { pr_number: prNumber, cost_usd: costUsd, issue_number: prNumber };
  }

  it("uses precise per-issue cost from telemetry when all PRs have cost_usd", () => {
    // 3 PRs each costing exactly $0.50 precise → total $1.50 → avg $0.50
    const prs = [
      makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
      makePr({ number: 11, commitCount: 1, createdAt: isoAgo(5), mergedAt: isoAgo(4) }),
      makePr({ number: 12, commitCount: 1, createdAt: isoAgo(6), mergedAt: isoAgo(5) }),
    ];
    const telemetryRows = [
      makeTelemetryRow(10, 0.5),
      makeTelemetryRow(11, 0.5),
      makeTelemetryRow(12, 0.5),
    ];
    // ccusage would give a different (worse) estimate
    const ccusage = { daily: [makeCcusage(0, 30.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => telemetryRows
    );

    expect(result.available).toBe(true);
    // Telemetry avg: 1.50 / 3 = 0.50 (not ccusage 30/3 = 10)
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(0.5, 3);
  });

  it("falls back to ccusage when telemetry provides no matching rows", () => {
    const prs = [makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) })];
    // Telemetry rows have wrong pr_number — no match
    const telemetryRows = [makeTelemetryRow(999, 5.0)];
    const ccusage = { daily: [makeCcusage(0, 3.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => telemetryRows
    );

    expect(result.available).toBe(true);
    // Falls back to ccusage: 3.0 / 1 = 3.0
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(3.0, 3);
  });

  it("averages over the known rows only when telemetry is partial (#6941)", () => {
    const prs = [
      makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
      makePr({ number: 11, commitCount: 1, createdAt: isoAgo(5), mergedAt: isoAgo(4) }),
    ];
    // Only one of two PRs has a telemetry row
    const telemetryRows = [makeTelemetryRow(10, 0.1)];
    const ccusage = { daily: [makeCcusage(0, 6.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => telemetryRows
    );

    expect(result.available).toBe(true);
    // Known rows only: $0.10 over the 1 costed PR; ccusage is not blended in.
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(0.1, 3);
    expect(result.sub_metrics.cost_coverage_n).toBe(1);
  });

  it("falls back to ccusage when telemetry reader returns null", () => {
    const prs = [makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) })];
    const ccusage = { daily: [makeCcusage(0, 4.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => null
    );

    expect(result.available).toBe(true);
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(4.0, 3);
  });

  it("falls back to ccusage when telemetry reader throws", () => {
    const prs = [makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) })];
    const ccusage = { daily: [makeCcusage(0, 5.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => {
        throw new Error("file not found");
      }
    );

    expect(result.available).toBe(true);
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(5.0, 3);
  });

  it("ignores telemetry rows without cost_usd (falls back to ccusage)", () => {
    const prs = [makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) })];
    // Row has no cost_usd field
    const telemetryRows = [{ pr_number: 10, issue_number: 10, subagent_tokens: 5000 }];
    const ccusage = { daily: [makeCcusage(0, 2.0)] };

    const result = collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => telemetryRows
    );

    expect(result.available).toBe(true);
    // No cost_usd in telemetry → falls back: 2.0 / 1 = 2.0
    expect(result.sub_metrics.cost_per_issue_usd).toBeCloseTo(2.0, 3);
  });
});

// ── review_coverage ────────────────────────────────────────────────────────

describe("collectQueueEfficiency — review_coverage", () => {
  const CCUSAGE = { daily: [makeCcusage(0, 3.0)] };

  /** 3 merged AI PRs in the current window. */
  const PRS = [
    makePr({ number: 10, commitCount: 1, createdAt: isoAgo(4), mergedAt: isoAgo(3) }),
    makePr({ number: 11, commitCount: 1, createdAt: isoAgo(5), mergedAt: isoAgo(4) }),
    makePr({ number: 12, commitCount: 1, createdAt: isoAgo(6), mergedAt: isoAgo(5) }),
  ];

  function collect(telemetryRows) {
    return collectQueueEfficiency(
      () => PRS,
      () => CCUSAGE,
      TEST_NOW,
      () => telemetryRows
    );
  }

  it("is 1 when every window row carries a real pass/flag verdict", () => {
    const result = collect([
      { pr_number: 10, reviewer_verdict: "pass" },
      { pr_number: 11, reviewer_verdict: "flag" },
      { pr_number: 12, reviewer_verdict: "pass" },
    ]);

    expect(result.sub_metrics.review_coverage).toBe(1);
  });

  it("drops when a window row records an error verdict", () => {
    // An `error` row means the reviewer could not run — the gate did not fire,
    // so it must not be counted as coverage the way a fail-open `pass` was.
    const result = collect([
      { pr_number: 10, reviewer_verdict: "pass" },
      { pr_number: 11, reviewer_verdict: "error" },
      { pr_number: 12, reviewer_verdict: "pass" },
    ]);

    expect(result.sub_metrics.review_coverage).toBeCloseTo(0.667, 3);
  });

  it("counts skipped rows as uncovered, denominator is window PRs not rows found", () => {
    // 3 window PRs (10, 11, 12); only 2 have a row at all, and one of those
    // is "skipped". Denominator is windowPrs.length (3), not the 2 rows
    // found, so this is 1/3 — not the pre-fix 1/2 (reviewed / rows.length).
    const result = collect([
      { pr_number: 10, reviewer_verdict: "pass" },
      { pr_number: 11, reviewer_verdict: "skipped" },
    ]);

    expect(result.sub_metrics.review_coverage).toBeCloseTo(0.333, 3);
  });

  // #5005: this test used to assert review_coverage === 1 for 3 window PRs
  // with only 1 in-window row — the exact bug the issue names. The
  // pre-fix denominator was windowRows.length (here, 1, after PR 999's
  // out-of-window row is filtered out), so 1 reviewed / 1 row = 1 read as
  // "full coverage" even though 2 of the 3 window PRs never got a review
  // row at all. The fixed denominator is windowPrs.length (3), so the true
  // value is 1/3 — a gate that only fired for 1 of 3 PRs is NOT full
  // coverage, and the metric now says so.
  it("scopes to window PRs, not just in-window rows found (denominator bug, #5005)", () => {
    const result = collect([
      { pr_number: 10, reviewer_verdict: "pass" },
      { pr_number: 999, reviewer_verdict: "error" }, // outside window, ignored either way
    ]);

    expect(result.sub_metrics.review_coverage).toBeCloseTo(0.333, 3);
  });

  it("is 0, not null or 1, when the review gate wrote zero rows for the window (#5005)", () => {
    // A gate that stops firing entirely must read as a falling number (0),
    // not as "no data" (null, the pre-fix behavior) or a flattering "fully
    // covered" (1) — the exact failure mode the metric exists to catch.
    const result = collect([]);
    expect(result.sub_metrics.review_coverage).toBe(0);
  });
});

// ── #6941: known-row cost, honest review denominator, null-safe scoring ────

describe("collectQueueEfficiency — known-row cost and coverage (#6941)", () => {
  const prsN = (n) =>
    Array.from({ length: n }, (_, i) =>
      makePr({
        number: 10 + i,
        commitCount: 1,
        createdAt: isoAgo(4 + i * 0.1),
        mergedAt: isoAgo(3 + i * 0.1),
      })
    );
  const run = (prs, rows, ccusage = null) =>
    collectQueueEfficiency(
      () => prs,
      () => ccusage,
      TEST_NOW,
      () => rows
    );

  it("averages 2 costed of 4 window PRs ($1 and $3) to $2 with cost_coverage_n 2", () => {
    const result = run(prsN(4), [
      { pr_number: 10, cost_usd: 1 },
      { pr_number: 11, cost_usd: 3 },
    ]);
    expect(result.sub_metrics.cost_per_issue_usd).toBe(2);
    expect(result.sub_metrics.cost_coverage_n).toBe(2);
    expect(result.sub_metrics.issues_merged).toBe(4);
  });

  it("falls back to ccusage only when it returned a non-zero total", () => {
    const zero = run(prsN(2), [], { daily: [makeCcusage(0, 0)] });
    expect(zero.sub_metrics.cost_per_issue_usd).toBeNull();
    const real = run(prsN(2), [], { daily: [makeCcusage(0, 4)] });
    expect(real.sub_metrics.cost_per_issue_usd).toBe(2);
    expect(real.sub_metrics.cost_coverage_n).toBe(0);
  });

  // #9308: a PR with no review evidence is uncovered whether or not the backstop
  // wrote it a row. Excluding stamped rows made coverage depend on which PRs the
  // backstop happened to reach (10/40 measured, 17/84 with evidence).
  it("counts unknown_reasons.reviewer_verdict rows and no-row PRs as uncovered (#9308)", () => {
    const result = run(prsN(3), [
      { pr_number: 10, reviewer_verdict: "pass" },
      {
        pr_number: 11,
        reviewer_verdict: null,
        unknown_reasons: { reviewer_verdict: "no-review-record" },
      },
    ]);
    // PR 11 is stamped unknown and PR 12 has no row at all: both uncovered.
    expect(result.sub_metrics.review_coverage).toBeCloseTo(0.333, 3);
    expect(result.sub_metrics.review_coverage_n).toBe(3);
  });

  // #8817: GitHub backfill rows land with reviewer_verdict null before the daily
  // reconciler stamps unknown_reasons. Their signature is every worker-session
  // field null (the backfill cannot recover them); an in-session row has a
  // model tier and labels, so a null verdict there is a failed write, not unknown.
  const BACKFILL = { labels: [], model_tier: null, tool_uses: null, subagent_tokens: null };
  const IN_SESSION = { labels: ["size:s"], model_tier: "sonnet", tool_uses: 5 };

  it("keeps backfill rows in the denominator and reports their count and share (#8817, #9308)", () => {
    const result = run(prsN(4), [
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
      { pr_number: 11, reviewer_verdict: "skipped", ...IN_SESSION },
      { pr_number: 12, reviewer_verdict: null, ...BACKFILL },
      {
        pr_number: 13,
        reviewer_verdict: null,
        ...IN_SESSION,
        unknown_reasons: { reviewer_verdict: "x" },
      },
    ]);
    expect(result.sub_metrics.review_coverage).toBe(0.25);
    expect(result.sub_metrics.review_coverage_n).toBe(4);
    expect(result.sub_metrics.review_coverage_unmeasured_n).toBe(2);
    expect(result.sub_metrics.review_coverage_unmeasured_share).toBe(0.5);
  });

  it("keeps an unmarked in-session null verdict in the denominator as uncovered (#8817)", () => {
    const result = run(prsN(3), [
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
      { pr_number: 11, reviewer_verdict: null, ...IN_SESSION },
    ]);
    expect(result.sub_metrics.review_coverage).toBeCloseTo(0.333, 3);
    expect(result.sub_metrics.review_coverage_unmeasured_n).toBe(0);
  });

  it("derives the backfill fixture from the writer's real output (#8817)", async () => {
    const { deriveTelemetryRows } = await import("../collect-queue-telemetry-from-github.mjs");
    const { rows } = deriveTelemetryRows(
      [
        {
          number: 10,
          headRefName: "worktree-agent-abc",
          body: "Closes #55",
          labels: [{ name: "agent-authored" }],
          createdAt: isoAgo(4),
          mergedAt: isoAgo(3),
        },
      ],
      []
    );
    const result = run(prsN(2), rows);
    expect(result.sub_metrics.review_coverage_unmeasured_n).toBe(1);
  });

  it("reports a null unmeasured share, never NaN, for an empty window (#8817)", () => {
    expect(reviewCoverage([], [])).toMatchObject({ share: null });
  });

  // #10536: a PR that never names a closing issue could never have gone
  // through implement-queue's review gate (the worker brief requires a
  // `Closes #<N>` line, one issue per PR), so counting it against
  // review_coverage's denominator measures something the gate was never
  // offered a chance to cover. Measured live 2026-12-07: #11061 and #11066
  // (both merged, both agent-authored, neither closing an issue) sat
  // permanently uncovered this way while review_coverage fell three days
  // straight (0.723 -> 0.692 -> 0.582).
  it("excludes a PR with no closing-issue reference from review_coverage's denominator (#10536)", () => {
    const result = run(
      [prsN(1)[0], makePr({ number: 20, body: "Refs #5 (tracked separately; must not close it)" })],
      [{ pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION }]
    );
    expect(result.sub_metrics.review_coverage).toBe(1);
    expect(result.sub_metrics.review_coverage_n).toBe(1);
    // The PR itself is still real merged work: other sub-metrics keep counting it.
    expect(result.sub_metrics.issues_merged).toBe(2);
  });

  // #12602: a PR merged on the low-risk fast path is merged with no review by
  // design (mbe-feature-drain REVIEW GATE), so its row is stamped
  // `fast-path-merge` and it leaves the denominator, as no-closing-issue does.
  it("excludes a fast-path merge from review_coverage's denominator (#12602)", () => {
    const result = run(prsN(2), [
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
      {
        pr_number: 11,
        reviewer_verdict: null,
        unknown_reasons: { reviewer_verdict: "fast-path-merge" },
      },
    ]);
    expect(result.sub_metrics.review_coverage).toBe(1);
    expect(result.sub_metrics.review_coverage_n).toBe(1);
    expect(result.sub_metrics.issues_merged).toBe(2);
  });

  // #11231: a batch PR closing several issues writes one telemetry row per
  // issue. Counting rows made 3 reviewed rows on 1 PR read as 3 reviewed PRs.
  it("counts a batch PR with several reviewed rows once (#11231)", () => {
    const result = run(prsN(4), [
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
      { pr_number: 10, reviewer_verdict: "pass", ...IN_SESSION },
    ]);
    expect(result.sub_metrics.review_coverage).toBe(0.25);
    expect(result.sub_metrics.review_coverage).toBeLessThanOrEqual(1);
  });

  it("passes telemetry rows into the baseline weeks", () => {
    const current = makePr({ number: 10, createdAt: isoAgo(4), mergedAt: isoAgo(3) });
    const prior = makePr({ number: 20, createdAt: isoAgo(11), mergedAt: isoAgo(10) });
    const result = run([current, prior], [{ pr_number: 20, cost_usd: 1.5 }]);
    expect(result.baseline.cost_per_issue_median).toBe(1.5);
  });

  it("keeps the composite finite when the baseline cost is unknown", () => {
    const current = makePr({ number: 10, createdAt: isoAgo(4), mergedAt: isoAgo(3) });
    const prior = makePr({ number: 20, createdAt: isoAgo(11), mergedAt: isoAgo(10) });
    const result = run([current, prior], []);
    expect(result.baseline.cost_per_issue_median).toBeNull();
    expect(Number.isFinite(result.baseline.composite_median)).toBe(true);
    expect(Number.isFinite(result.composite)).toBe(true);
  });
});

// ── readMergedAiPrsPaged / defaultReadPrs — paged fetch (#5746) ────────────
//
// Replaces the old single `pr list --limit 45 --json ...,commits,...` call
// (which capped total PRs to stay under GitHub's GraphQL node budget, and in
// practice covered only ~2.5 days rather than the intended 7 — root cause of
// #5738's false regression) with two passes: a cheap list call over the
// lookback window without `commits`, then a per-PR `pr view` call for
// `commits` — but only for AI PRs, since non-AI PRs are filtered out by
// collectQueueEfficiency immediately anyway.

/** Batched-commit fake: one call, returns Map<number, commits> built from a per-PR fn. */
function fakeFetchCommits(perPr) {
  return vi.fn((numbers) => new Map(numbers.map((n) => [n, perPr(n)])));
}

describe("readMergedAiPrsPaged (paged fetch by merged date, #5746)", () => {
  const NOW = new Date("2026-09-25T12:00:00Z");

  it("fetches merged PRs over the lookback window without requesting commits", () => {
    const ghClient = { pr: { list: vi.fn().mockReturnValue([]), view: vi.fn() } };

    readMergedAiPrsPaged(ghClient, NOW);

    expect(ghClient.pr.list).toHaveBeenCalledWith([
      "--search",
      "merged:>=2026-09-17",
      "--limit",
      "500",
      "--json",
      "number,state,headRefName,author,createdAt,mergedAt,closedAt,labels,body",
    ]);
  });

  // #12690: additions/deletions in the bulk list make gh-client's REST fallback
  // issue one detail request (one Node subprocess) per listed PR, ~600 serial
  // calls over the lookback window. Only agent PRs without a size: label need
  // them, so those are read per PR, capped.
  it("reads additions/deletions only for agent PRs lacking a size: label, capped (#12690)", () => {
    const mergedAt = "2026-09-24T12:00:00Z";
    const prs = [
      { number: 1, headRefName: "worktree-agent-a", labels: [], mergedAt },
      { number: 2, headRefName: "worktree-agent-b", labels: [{ name: "size:m" }], mergedAt },
      { number: 3, headRefName: "feature/human", labels: [], mergedAt },
    ];
    const view = vi.fn().mockReturnValue({ additions: 10, deletions: 5 });
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view } };
    const fetchCommits = fakeFetchCommits(() => []);

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(view).toHaveBeenCalledTimes(1);
    expect(view).toHaveBeenCalledWith(1, ["--json", "additions,deletions"]);
    expect(result[0]).toMatchObject({ additions: 10, deletions: 5 });
  });

  it("fetches commits in ONE batched call (O(batches), not O(PRs)) and skips non-AI PRs", () => {
    const mergedAt = "2026-09-24T12:00:00Z";
    const prs = [
      { number: 1, headRefName: "worktree-agent-abc", labels: [{ name: "size:s" }], mergedAt },
      { number: 2, headRefName: "feature/human-work", labels: [{ name: "feature" }], mergedAt },
    ];
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view: vi.fn() } };
    const fetchCommits = fakeFetchCommits(() => [
      { messageHeadline: "a" },
      { messageHeadline: "b" },
    ]);

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(ghClient.pr.view).not.toHaveBeenCalled();
    expect(fetchCommits).toHaveBeenCalledTimes(1);
    expect(fetchCommits).toHaveBeenCalledWith([1]);
    expect(result[0]).toMatchObject({
      commitCount: 2,
      commits: [{ messageHeadline: "a" }, { messageHeadline: "b" }],
    });
    expect(result[1]).toMatchObject({ commitCount: 1 });
    expect(result[1].commits).toBeUndefined();
  });

  it("does not call pr.view once per AI PR: 110 AI PRs cost one commit-fetch call (#6549)", () => {
    const mergedAt = "2026-09-24T12:00:00Z";
    const prs = Array.from({ length: 110 }, (_, i) => ({
      number: i + 1,
      headRefName: "worktree-agent-x",
      labels: [{ name: "size:s" }],
      mergedAt,
    }));
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view: vi.fn() } };
    const fetchCommits = fakeFetchCommits(() => [{ messageHeadline: "a" }]);

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(result).toHaveLength(110);
    expect(ghClient.pr.view).not.toHaveBeenCalled();
    expect(fetchCommits).toHaveBeenCalledTimes(1);
  });

  it("propagates a thrown error from the list call", () => {
    const ghClient = {
      pr: {
        list: vi.fn().mockImplementation(() => {
          throw new Error("gh not authenticated");
        }),
        view: vi.fn(),
      },
    };

    expect(() => readMergedAiPrsPaged(ghClient, NOW)).toThrow("gh not authenticated");
  });

  // GitHub's search API has no `state:merged` qualifier: under gh-client's
  // REST fallback (no `gh` binary), `--state merged` becomes `state:merged`
  // and the search returns total_count 0 (measured). `merged:>=` already
  // implies merged, so the flag must not be sent at all.
  it("does not pass --state merged (unrecognised by the REST search fallback)", () => {
    const ghClient = { pr: { list: vi.fn().mockReturnValue([]), view: vi.fn() } };

    readMergedAiPrsPaged(ghClient, NOW);

    const args = ghClient.pr.list.mock.calls[0][0];
    expect(args).not.toContain("--state");
    expect(args).not.toContain("merged");
  });

  // The `merged:>=` qualifier is date-granular and searches one extra day
  // of slack, so the list returns PRs merged up to ~8.5 days ago. Those
  // must not reach collectQueueEfficiency: they land in baseline week 1
  // (days 7-14) as a 1-1.5-day slice posing as a full 3-week baseline.
  it("drops PRs merged before exactly 7 days ago, without fetching their commits", () => {
    const prs = [
      {
        number: 1,
        headRefName: "worktree-agent-old",
        labels: [],
        mergedAt: "2026-09-18T00:00:00Z",
      },
      {
        number: 2,
        headRefName: "worktree-agent-new",
        labels: [],
        mergedAt: "2026-09-18T12:00:00Z",
      },
    ];
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view: vi.fn() } };
    const fetchCommits = fakeFetchCommits(() => [{ messageHeadline: "a" }]);

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(result.map((pr) => pr.number)).toEqual([2]);
    expect(fetchCommits).toHaveBeenCalledTimes(1);
    expect(fetchCommits).toHaveBeenCalledWith([2]);
  });

  it("a PR merged 7.5 days ago yields no baseline and no regression", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const at = (days) => new Date(+NOW - days * DAY).toISOString();
    const prs = [
      // Inside the 8-day search slack, outside the 7-day window: all 1-commit
      // (perfect first pass), so if it leaked into baseline week 1 it would
      // make the current window's multi-commit PRs look like a regression.
      ...Array.from({ length: 10 }, (_, i) => ({
        number: i,
        headRefName: "worktree-agent-stale",
        labels: [],
        createdAt: at(7.6),
        mergedAt: at(7.5),
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        number: 100 + i,
        headRefName: "worktree-agent-current",
        labels: [],
        createdAt: at(2.1),
        mergedAt: at(2),
      })),
    ];
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view: vi.fn() } };
    const fetchCommits = fakeFetchCommits((n) =>
      n >= 100 && n < 106
        ? [{ messageHeadline: "a" }, { messageHeadline: "b" }, { messageHeadline: "c" }]
        : [{ messageHeadline: "a" }]
    );

    const result = collectQueueEfficiency(
      () => readMergedAiPrsPaged(ghClient, NOW, fetchCommits),
      () => null,
      NOW,
      () => []
    );

    expect(result.available).toBe(true);
    expect(result.baseline).toBeNull();
    expect(result.regressions).toEqual([]);
  });
});

describe("defaultReadPrs (gh CLI wiring via the injected ghClient)", () => {
  const NOW = new Date("2026-09-25T12:00:00Z");

  it("delegates to readMergedAiPrsPaged and derives commitCount for an AI PR", () => {
    const prs = [
      {
        number: 1,
        headRefName: "worktree-agent-abc",
        labels: [],
        mergedAt: "2026-09-24T12:00:00Z",
      },
    ];
    const ghClient = { pr: { list: vi.fn().mockReturnValue(prs), view: vi.fn() } };
    const fetchCommits = fakeFetchCommits(() => [{ messageHeadline: "x" }]);

    const result = defaultReadPrs(ghClient, NOW, fetchCommits);

    expect(result).toEqual([{ ...prs[0], commits: [{ messageHeadline: "x" }], commitCount: 1 }]);
  });

  it("returns null when ghClient.pr.list throws", () => {
    const ghClient = {
      pr: {
        list: vi.fn().mockImplementation(() => {
          throw new Error("gh not authenticated");
        }),
        view: vi.fn(),
      },
    };

    expect(defaultReadPrs(ghClient, NOW)).toBeNull();
  });
});

// ── fetchCommitsBatched — batched GraphQL commit reader (#6549 review) ──────

/** Builds a `gh api graphql` JSON response for the batched alias query. */
function batchResponse(byPr) {
  const repository = Object.fromEntries(
    Object.entries(byPr).map(([n, { headlines, hasNextPage = false, endCursor = null }]) => [
      `p${n}`,
      {
        commits: {
          pageInfo: { hasNextPage, endCursor },
          nodes: headlines.map((h) => ({ commit: { messageHeadline: h } })),
        },
      },
    ])
  );
  return JSON.stringify({ data: { repository } });
}

/** Extracts the `query=...` value from a recorded gh argv. */
function queryOf(args) {
  return args.find((a) => a.startsWith("query=")).slice("query=".length);
}

describe("fetchCommitsBatched (injected gh exec)", () => {
  const env = { GITHUB_REPOSITORY: "acme/widgets" };

  it("builds one aliased pullRequest field per integer id and passes owner/name as variables", () => {
    const exec = vi.fn(() => batchResponse({ 1: { headlines: [] }, 4: { headlines: [] } }));

    fetchCommitsBatched([1, 2.5, "3", 4, Number.NaN], { exec, env });

    expect(exec).toHaveBeenCalledTimes(1);
    const args = exec.mock.calls[0][0];
    expect(args.slice(0, 2)).toEqual(["api", "graphql"]);
    expect(args).toContain("owner=acme");
    expect(args).toContain("name=widgets");
    const query = queryOf(args);
    expect(query).toContain("p1: pullRequest(number: 1)");
    expect(query).toContain("p4: pullRequest(number: 4)");
    expect(query).not.toMatch(/p2|p3|NaN/);
    expect(query).toContain("pageInfo { hasNextPage endCursor }");
  });

  it("rejects a repository slug that is not a plain owner/name", () => {
    const exec = vi.fn();
    expect(() =>
      fetchCommitsBatched([1], { exec, env: { GITHUB_REPOSITORY: 'acme/w") { x } #' } })
    ).toThrow(/unrecognised repository slug/);
    expect(exec).not.toHaveBeenCalled();
  });

  it("resolves the slug through gh repo view when GITHUB_REPOSITORY is unset", () => {
    const exec = vi.fn((args) =>
      args[0] === "repo" ? "acme/widgets\n" : batchResponse({ 1: { headlines: ["a"] } })
    );

    const result = fetchCommitsBatched([1], { exec, env: {} });

    expect(exec.mock.calls[0][0].slice(0, 2)).toEqual(["repo", "view"]);
    expect(result.get(1)).toEqual([{ messageHeadline: "a" }]);
  });

  it("parses each alias into messageHeadline entries keyed by PR number", () => {
    const exec = vi.fn(() =>
      batchResponse({ 7: { headlines: ["a", "b"] }, 9: { headlines: ["c"] } })
    );

    const result = fetchCommitsBatched([7, 9], { exec, env });

    expect(result.get(7)).toEqual([{ messageHeadline: "a" }, { messageHeadline: "b" }]);
    expect(result.get(9)).toEqual([{ messageHeadline: "c" }]);
  });

  it("chunks at 25 PRs per GraphQL call", () => {
    const numbers = Array.from({ length: 60 }, (_, i) => i + 1);
    const exec = vi.fn(() => batchResponse({}));

    fetchCommitsBatched(numbers, { exec, env });

    expect(exec).toHaveBeenCalledTimes(3);
    const aliasCounts = exec.mock.calls.map(
      ([args]) => (queryOf(args).match(/: pullRequest\(/g) ?? []).length
    );
    expect(aliasCounts).toEqual([25, 25, 10]);
  });

  it("maps a PR whose alias is missing from the response to []", () => {
    const exec = vi.fn(() => batchResponse({ 1: { headlines: ["a"] } }));

    const result = fetchCommitsBatched([1, 2], { exec, env });

    expect(result.get(2)).toEqual([]);
  });

  it("pages past 100 commits via endCursor instead of silently undercounting", () => {
    const first = Array.from({ length: 100 }, (_, i) => `c${i}`);
    const exec = vi.fn((args) => {
      const query = queryOf(args);
      if (query.includes("$cursor")) {
        expect(args).toContain("cursor=CUR1");
        expect(args).toContain("number=5");
        return JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                commits: {
                  pageInfo: { hasNextPage: false, endCursor: "CUR2" },
                  nodes: [{ commit: { messageHeadline: "c100" } }],
                },
              },
            },
          },
        });
      }
      return batchResponse({ 5: { headlines: first, hasNextPage: true, endCursor: "CUR1" } });
    });

    const result = fetchCommitsBatched([5], { exec, env });

    expect(exec).toHaveBeenCalledTimes(2);
    expect(result.get(5)).toHaveLength(101);
    expect(result.get(5)[100]).toEqual({ messageHeadline: "c100" });
  });

  it("throws when the GraphQL response carries errors and no data", () => {
    const exec = vi.fn(() => JSON.stringify({ errors: [{ message: "boom" }] }));
    expect(() => fetchCommitsBatched([1], { exec, env })).toThrow(/boom/);
  });
});

describe("readMergedAiPrsPaged — fallback when the batched commit fetch fails", () => {
  const NOW = new Date("2026-09-25T12:00:00Z");
  const mergedAt = "2026-09-24T12:00:00Z";
  const prs = [
    { number: 1, headRefName: "worktree-agent-a", labels: [{ name: "size:s" }], mergedAt },
    { number: 2, headRefName: "worktree-agent-b", labels: [{ name: "size:s" }], mergedAt },
  ];

  it("falls back to per-PR ghClient.pr.view (gh-client transport) when the batch throws", () => {
    const ghClient = {
      pr: {
        list: vi.fn().mockReturnValue(prs),
        view: vi.fn().mockReturnValue({ commits: [{ messageHeadline: "v" }] }),
      },
    };
    const fetchCommits = vi.fn(() => {
      throw new Error("spawnSync gh ENOENT");
    });

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(ghClient.pr.view).toHaveBeenCalledTimes(2);
    expect(ghClient.pr.view).toHaveBeenCalledWith(1, ["--json", "commits"]);
    expect(result.map((pr) => pr.commitCount)).toEqual([1, 1]);
  });

  it("keeps gh-client's typed error when the per-PR fallback fails too", () => {
    const ghClient = {
      pr: {
        list: vi.fn().mockReturnValue(prs),
        view: vi.fn(() => {
          throw new GhAuthError("GET", "/repos/x", 401, "Bad credentials");
        }),
      },
    };
    const fetchCommits = vi.fn(() => {
      throw new Error("graphql blocked");
    });

    expect(() => readMergedAiPrsPaged(ghClient, NOW, fetchCommits)).toThrow(GhAuthError);
  });

  it("fails fast instead of running a 609-PR serial fallback when GraphQL is unavailable session-wide (mbe-evening, 2026-12-17)", () => {
    // Measured live: 609 PRs merged in the 8-day lookback window on this
    // repo, under a Claude Code Remote session where `gh api graphql` is
    // blocked for every call, not just a one-off. The batched fetch always
    // fails there, and the old code always fell back to one serial
    // `ghClient.pr.view` per agent PR — 609 sequential subprocess+network
    // round trips, which is what made the routine hang for 20+ minutes.
    const manyAgentPrs = Array.from({ length: 61 }, (_, i) => ({
      number: i + 1,
      headRefName: `worktree-agent-${i + 1}`,
      labels: [],
      mergedAt,
    }));
    const ghClient = {
      pr: {
        list: vi.fn().mockReturnValue(manyAgentPrs),
        view: vi.fn().mockReturnValue({ commits: [{ messageHeadline: "v" }] }),
      },
    };
    const fetchCommits = vi.fn(() => {
      // The exact shape the Claude Code Remote proxy prints (#6312):
      // no URL, a 403, and gh's own sentence.
      const err = new Error(
        "Command failed: gh repo view --json nameWithOwner --jq .nameWithOwner"
      );
      err.stderr =
        'non-200 OK status code: 403 Forbidden body: "{\\"message\\":\\"GitHub GraphQL is not available from Claude Code sessions' +
        '; use the REST API (gh api repos/{owner}/{repo}/...)."}"';
      throw err;
    });

    expect(() => readMergedAiPrsPaged(ghClient, NOW, fetchCommits)).toThrow(
      GhGraphqlUnavailableError
    );
    expect(ghClient.pr.view).not.toHaveBeenCalled();
  });

  it("still falls back per-PR under the cap even when the error looks GraphQL-shaped (small batches keep working, #6039/#3689)", () => {
    const fetchCommits = vi.fn(() => {
      const err = new Error("boom");
      err.stderr = 'non-200 OK status code: 403 Forbidden body: "GitHub GraphQL is not available"';
      throw err;
    });
    const ghClient = {
      pr: {
        list: vi.fn().mockReturnValue(prs),
        view: vi.fn().mockReturnValue({ commits: [{ messageHeadline: "v" }] }),
      },
    };

    const result = readMergedAiPrsPaged(ghClient, NOW, fetchCommits);

    expect(ghClient.pr.view).toHaveBeenCalledTimes(2);
    expect(result.map((pr) => pr.commitCount)).toEqual([1, 1]);
  });
});

describe("buildReviewCoverageTrail (#8184)", () => {
  const row = (date, value, n, extra = {}) => ({
    date,
    sensor: "queueEfficiency",
    available: true,
    sub_metrics: { review_coverage: value, review_coverage_n: n },
    ...extra,
  });

  it("appends the current reading to the two most recent earlier days", () => {
    const rows = [
      row("2026-10-27", 0.3, 20),
      row("2026-10-28", 0.286, 21),
      row("2026-10-29", 0.211, 19),
    ];
    expect(
      buildReviewCoverageTrail(
        rows,
        { review_coverage: 0.167, review_coverage_n: 18 },
        "2026-10-30"
      )
    ).toEqual([
      { value: 0.286, n: 21 },
      { value: 0.211, n: 19 },
      { value: 0.167, n: 18 },
    ]);
  });

  it("ignores same-day rows, other sensors, unavailable rows and rows without a coverage value", () => {
    const rows = [
      row("2026-10-29", 0.211, 19),
      row("2026-10-30", 0.9, 30),
      { date: "2026-10-28", sensor: "sdlcSpeed", available: true },
      row("2026-10-28", 0.5, 20, { available: false }),
      row("2026-10-27", null, 0),
    ];
    expect(
      buildReviewCoverageTrail(
        rows,
        { review_coverage: 0.167, review_coverage_n: 18 },
        "2026-10-30"
      )
    ).toEqual([
      { value: 0.211, n: 19 },
      { value: 0.167, n: 18 },
    ]);
  });

  it("returns only the current reading with no history, and [] when current has no coverage", () => {
    expect(
      buildReviewCoverageTrail(null, { review_coverage: 0.2, review_coverage_n: 16 }, "2026-10-30")
    ).toEqual([{ value: 0.2, n: 16 }]);
    expect(buildReviewCoverageTrail([], { review_coverage: null }, "2026-10-30")).toEqual([]);
  });
});
