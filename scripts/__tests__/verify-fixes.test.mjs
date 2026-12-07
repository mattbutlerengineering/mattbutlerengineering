import { describe, it, expect } from "vitest";
import { GhAuthError } from "@mbe/gh-client";
import {
  verifyIssue,
  shouldActOnResult,
  verifyCiFix,
  verifyAcmm,
  verifyAudit,
  verifySentry,
  verifyBug,
  verifySecurity,
  queryClosedIssuesWithSensorLabels,
} from "../verify-fixes.mjs";

const issueWith = (...labels) => ({
  number: 1,
  title: "Test issue",
  body: "",
  labels: labels.map((name) => ({ name })),
});

// Fake VerifyDeps builders — no real `gh` calls or filesystem reads.
const depsWithRuns = (runs) => ({
  listWorkflowRuns: () => runs,
  readJson: () => {
    throw new Error("readJson should not be called by this verifier");
  },
});

const depsThatThrowOnRuns = () => ({
  listWorkflowRuns: () => {
    throw new Error("gh unavailable");
  },
  readJson: () => {
    throw new Error("readJson should not be called by this verifier");
  },
});

const depsWithJson = (json) => ({
  listWorkflowRuns: () => {
    throw new Error("listWorkflowRuns should not be called by this verifier");
  },
  readJson: () => json,
});

const depsThatThrowOnRead = () => ({
  listWorkflowRuns: () => {
    throw new Error("listWorkflowRuns should not be called by this verifier");
  },
  readJson: () => {
    throw new Error("file not found");
  },
});

// ---------------------------------------------------------------------------
// Unhandled labels must abstain, not act.
//
// verifyIssue's fall-through used to omit `confidence`, and the caller gated
// its side effects on `result.confidence !== "skip"` — so `undefined !==
// "skip"` read as "act". An issue carrying a label no verifier handles (today:
// `meta-improvement`, which the registry stamps but verifyIssue has no branch
// for) was commented on and reopened purely because nothing could check it.
// ---------------------------------------------------------------------------

describe("verifyIssue — unhandled labels", () => {
  it("abstains with confidence: skip when no verifier matches", () => {
    const result = verifyIssue(issueWith("meta-improvement"));

    expect(result.confidence).toBe("skip");
    expect(result.verified).toBe(false);
  });

  it("abstains for an issue with no labels at all", () => {
    expect(verifyIssue({ number: 2, title: "t", body: "" }).confidence).toBe("skip");
  });

  it("keeps the caller from commenting or reopening on an abstention", () => {
    expect(shouldActOnResult(verifyIssue(issueWith("meta-improvement")))).toBe(false);
  });
});

describe("shouldActOnResult", () => {
  it("acts on a definite verdict, whatever its confidence", () => {
    expect(shouldActOnResult({ verified: true })).toBe(true);
    expect(shouldActOnResult({ verified: false, confidence: "low" })).toBe(true);
    expect(shouldActOnResult({ verified: true, confidence: "medium" })).toBe(true);
  });

  it("never acts on an abstention", () => {
    expect(shouldActOnResult({ verified: false, confidence: "skip" })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// verifyCiFix — injected `listWorkflowRuns`, zero real `gh` calls.
// ---------------------------------------------------------------------------

describe("verifyCiFix", () => {
  // #6659: cancelled/skipped runs are not outcomes and must not enter the rate.
  it("ignores cancelled runs: 7 success + 3 cancelled verifies at 100%", () => {
    const runs = [
      ...Array(7).fill({ status: "completed", conclusion: "success" }),
      ...Array(3).fill({ status: "completed", conclusion: "cancelled" }),
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("100%");
  });

  it("abstains when every completed run was cancelled", () => {
    const runs = Array(3).fill({ status: "completed", conclusion: "cancelled" });
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
  });

  it("still reports not verified for 6 success + 4 failure", () => {
    const runs = [
      ...Array(6).fill({ status: "completed", conclusion: "success" }),
      ...Array(4).fill({ status: "completed", conclusion: "failure" }),
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBeUndefined();
    expect(result.reason).toContain("60%");
  });

  it("verifies when CI pass rate is above the 90% threshold", () => {
    const runs = [
      ...Array(9).fill({ status: "completed", conclusion: "success" }),
      { status: "completed", conclusion: "failure" },
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("90%");
  });

  // ---------------------------------------------------------------------
  // #4246: verifyCiFix used to read the last 10 workflow runs on `main`
  // with NO workflow-name filter, so a dip in unrelated automation
  // workflows (`claude`, `Revert RCA Detection`, `Auto-Merge Policy`,
  // `Synthetic Monitoring`, …) reopened already-fixed, already-verified
  // `ci-fix` issues (#4211, #4208). It must query only the `CI` workflow
  // (whose `CI Gate` job is the actual thing a `ci-fix` fix targets).
  // ---------------------------------------------------------------------

  it("scopes the workflow-run query to the CI workflow, not all workflows on main", () => {
    let capturedArgs = null;
    const deps = {
      listWorkflowRuns: (args) => {
        capturedArgs = args;
        return Array(10).fill({ status: "completed", conclusion: "success" });
      },
      readJson: () => {
        throw new Error("readJson should not be called by this verifier");
      },
    };

    verifyCiFix(deps);

    expect(capturedArgs).toContain("--workflow");
    expect(capturedArgs[capturedArgs.indexOf("--workflow") + 1]).toBe("CI");
  });

  it("reproduces the false-positive shape: a merged, CI-green fix must not be reopened by a dip in unrelated-workflow noise", () => {
    // Simulates real `gh run list --workflow CI` filtering: the CI-scoped
    // view is clean (the fix's own workflow is healthy), while an unscoped
    // query mixing in unrelated automation workflows would read as a dip
    // below the 90% threshold — exactly the shape observed on #4211 (80%)
    // and #4208 (67%).
    const ciOnlyRuns = Array(10).fill({ status: "completed", conclusion: "success" });
    const unscopedNoisyRuns = [
      ...Array(6).fill({ status: "completed", conclusion: "success" }),
      ...Array(4).fill({ status: "completed", conclusion: "failure" }), // unrelated workflow noise
    ];
    const deps = {
      listWorkflowRuns: (args) => (args.includes("--workflow") ? ciOnlyRuns : unscopedNoisyRuns),
      readJson: () => {
        throw new Error("readJson should not be called by this verifier");
      },
    };

    const result = verifyCiFix(deps);

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("CI pass rate on main");
  });

  it("does not verify when CI pass rate is below 90%", () => {
    const runs = [
      ...Array(8).fill({ status: "completed", conclusion: "success" }),
      ...Array(2).fill({ status: "completed", conclusion: "failure" }),
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.reason).toContain("still low");
  });

  it("verifies at exactly the 90% boundary", () => {
    // 9/10 = 90.0% exactly — the `>= 90` boundary must include this.
    const runs = [
      ...Array(9).fill({ status: "completed", conclusion: "success" }),
      { status: "completed", conclusion: "failure" },
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.reason).toContain("90% (9/10");
    expect(result.verified).toBe(true);
  });

  it("abstains (does not comment or reopen) when CI runs cannot be queried", () => {
    // A query failure is data being unavailable, not evidence of a
    // regression — same class of bug as #4207 below. Must abstain, not
    // read as a definite "not verified" that triggers a reopen.
    const result = verifyCiFix(depsThatThrowOnRuns());

    expect(result.verified).toBe(false);
    expect(result.reason).toBe("Could not query CI runs");
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  // ---------------------------------------------------------------------
  // #4246 (second reopening, 2026-08-16): the CI-workflow scoping fix
  // above closed the "unrelated noise" gap but left one more — a query
  // that *succeeds* yet returns zero *completed* CI-workflow runs (e.g.
  // the REST-fallback path filters by workflow name only after applying
  // `--limit`, so a burst of unrelated automation runs can crowd every CI
  // run out of the last N results) computed `0/0 = 0%` and reported a
  // confident "still low: 0%" — which reopened this very issue again.
  // Zero completed runs is missing data, not a regression; must abstain.
  // ---------------------------------------------------------------------

  it("abstains (does not comment or reopen) when zero completed CI runs are found", () => {
    const result = verifyCiFix(depsWithRuns([]));

    expect(result.verified).toBe(false);
    expect(result.reason).not.toContain("still low");
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("abstains when runs are returned but none have finished yet (all in_progress/queued)", () => {
    const runs = [
      { status: "in_progress", conclusion: null },
      { status: "queued", conclusion: null },
    ];
    const result = verifyCiFix(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  // ---------------------------------------------------------------------
  // #10738: one shared "last 10 runs" window reopened unrelated, already-fixed
  // ci-fix issues when a contemporaneous incident had itself already been
  // fixed. Rule (needs the issue's fix time, so it only applies when given):
  //  1. runs that started before the fix are irrelevant to it;
  //  2. too few post-fix runs -> abstain;
  //  3. rate < 90% but newest run passed and the failures form one
  //     contiguous block (a recovered incident) -> abstain;
  //  4. newest run failing (ongoing regression) still reopens.
  // ---------------------------------------------------------------------

  describe("temporal awareness (#10738)", () => {
    const FIXED_AT = "2026-11-30T15:00:00Z";
    const run = (conclusion, minute) => ({
      status: "completed",
      conclusion,
      createdAt: `2026-11-30T${String(16 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00Z`,
    });
    // gh returns newest first.
    const newestFirst = (...runs) =>
      [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    it("does not reopen when a post-fix incident was already recovered by a later green run", () => {
      const runs = newestFirst(
        run("success", 90),
        run("success", 80),
        run("success", 70),
        run("failure", 60),
        run("failure", 50),
        run("failure", 40),
        run("success", 30),
        run("success", 20),
        run("success", 10),
        run("success", 0)
      );
      const result = verifyCiFix(depsWithRuns(runs), { fixedAt: FIXED_AT });

      expect(result.verified).toBe(false);
      expect(result.confidence).toBe("skip");
      expect(shouldActOnResult(result)).toBe(false);
    });

    it("still reopens an ongoing regression (newest run failing)", () => {
      const runs = newestFirst(
        run("failure", 90),
        run("failure", 80),
        run("failure", 70),
        run("success", 60),
        run("success", 50),
        run("success", 40)
      );
      const result = verifyCiFix(depsWithRuns(runs), { fixedAt: FIXED_AT });

      expect(result.verified).toBe(false);
      expect(result.confidence).toBeUndefined();
      expect(shouldActOnResult(result)).toBe(true);
    });

    it("ignores runs that predate the fix", () => {
      const runs = newestFirst(
        run("success", 90),
        run("success", 80),
        run("success", 70),
        { ...run("failure", 0), createdAt: "2026-11-30T10:00:00Z" },
        { ...run("failure", 0), createdAt: "2026-11-30T09:00:00Z" },
        { ...run("failure", 0), createdAt: "2026-11-30T08:00:00Z" }
      );
      const result = verifyCiFix(depsWithRuns(runs), { fixedAt: FIXED_AT });

      expect(result.verified).toBe(true);
      expect(result.reason).toContain("100%");
    });

    it("abstains when too few runs post-date the fix", () => {
      const runs = newestFirst(run("failure", 90), run("failure", 80));
      const result = verifyCiFix(depsWithRuns(runs), { fixedAt: FIXED_AT });

      expect(result.confidence).toBe("skip");
    });
  });
});

// ---------------------------------------------------------------------------
// verifyAcmm — injected `readJson`, zero real filesystem reads.
// ---------------------------------------------------------------------------

describe("verifyAcmm", () => {
  it("verifies when the named ACMM criterion now passes", () => {
    const state = {
      currentLevel: 3,
      checks: { "acmm:foo-bar": { passed: true, evidence: "found 3 files" } },
    };
    const result = verifyAcmm("fix acmm:foo-bar gap", depsWithJson(state));

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("acmm:foo-bar");
  });

  it("does not verify when the named ACMM criterion still fails", () => {
    const state = { currentLevel: 3, checks: { "acmm:foo-bar": { passed: false } } };
    const result = verifyAcmm("fix acmm:foo-bar gap", depsWithJson(state));

    expect(result.verified).toBe(false);
    expect(result.reason).toContain("still failing");
  });

  it("returns a low-confidence overall summary when no criterion is named", () => {
    const state = {
      currentLevel: 2,
      checks: { a: { passed: true }, b: { passed: false } },
    };
    const result = verifyAcmm("generic improvement", depsWithJson(state));

    expect(result.verified).toBe(true);
    expect(result.confidence).toBe("low");
    expect(result.reason).toContain("1/2");
  });

  it("abstains (does not comment or reopen) when ACMM state is unavailable", () => {
    const result = verifyAcmm("fix acmm:foo-bar gap", depsThatThrowOnRead());

    expect(result.verified).toBe(false);
    expect(result.reason).toBe("ACMM state not available");
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  // #11261: the cached state.json can be a snapshot taken before the fix's PR
  // merged. A criterion that reads `passed: false` in that snapshot is not
  // evidence the fix regressed — the audit never saw it. Must abstain, not
  // reopen, mirroring the #10738 temporal rule in verifyCiFix.
  it("abstains when the cached ACMM state predates the issue's fix", () => {
    const state = {
      currentLevel: 3,
      lastRun: "2026-12-07T14:49:30.484Z",
      checks: { "acmm:foo-bar": { passed: false, evidence: "not found" } },
    };
    const result = verifyAcmm("fix acmm:foo-bar gap", depsWithJson(state), {
      fixedAt: "2026-12-07T15:31:08.000Z",
    });

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(result.reason).toContain("predates");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("still verifies a stale-snapshot pass as long as it postdates the fix", () => {
    const state = {
      currentLevel: 3,
      lastRun: "2026-12-07T16:00:00.000Z",
      checks: { "acmm:foo-bar": { passed: true, evidence: "found 3 files" } },
    };
    const result = verifyAcmm("fix acmm:foo-bar gap", depsWithJson(state), {
      fixedAt: "2026-12-07T15:31:08.000Z",
    });

    expect(result.verified).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// verifyAudit — injected `readJson`, zero real filesystem reads.
// ---------------------------------------------------------------------------

describe("verifyAudit", () => {
  const inventory = {
    surfaces: [{ url: "https://example.com/", scores: { performance: 0.95, seo: 0.92 } }],
  };

  it("verifies when all Lighthouse scores are >= 0.9", () => {
    const result = verifyAudit(
      "Fix perf",
      "See https://example.com/ for details",
      depsWithJson(inventory)
    );

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("All Lighthouse scores");
  });

  it("does not verify when some Lighthouse scores are below 0.9", () => {
    const lowScoring = {
      surfaces: [{ url: "https://example.com/", scores: { performance: 0.7 } }],
    };
    const result = verifyAudit(
      "Fix perf",
      "See https://example.com/ for details",
      depsWithJson(lowScoring)
    );

    expect(result.verified).toBe(false);
    expect(result.reason).toContain("below 0.9");
  });

  // #4246 / #4207: an `audit`-labeled issue ("Dialog/Drawer/CommandPalette/
  // ConfirmDialog closed-state assertions") was reopened with the reason
  // "Lighthouse inventory not available — run a site audit first" — a data
  // availability failure, not evidence the fix regressed. It must abstain.
  it("abstains (does not comment or reopen) when the inventory is unavailable", () => {
    const result = verifyAudit("Fix perf", "no url here", depsThatThrowOnRead());

    expect(result.verified).toBe(false);
    expect(result.reason).toContain("run a site audit first");
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("abstains with low confidence when the issue body has no matching surface", () => {
    const result = verifyAudit("Fix perf", "no url here", depsWithJson(inventory));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("low");
  });
});

// ---------------------------------------------------------------------------
// verifySentry / verifySecurity — no I/O, fixed results.
// ---------------------------------------------------------------------------

describe("verifySentry", () => {
  it("always abstains — Sentry verification is not yet available", () => {
    const result = verifySentry();

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
  });
});

describe("verifySecurity", () => {
  it("abstains: no real check runs, so it must not be actionable", () => {
    const result = verifySecurity();

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("routes a security-labeled issue to an abstention, never a reopen", () => {
    const result = verifyIssue({ labels: [{ name: "security" }], title: "fix(security): x" });

    expect(shouldActOnResult(result)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// verifyBug — injected `listWorkflowRuns`, zero real `gh` calls.
// ---------------------------------------------------------------------------

describe("verifyBug", () => {
  it("verifies when the latest completed CI run on main passed", () => {
    const runs = [{ status: "completed", conclusion: "success" }];
    const result = verifyBug(depsWithRuns(runs));

    expect(result.verified).toBe(true);
    expect(result.confidence).toBe("medium");
  });

  it("does not verify when the latest completed CI run on main failed", () => {
    const runs = [{ status: "completed", conclusion: "failure" }];
    const result = verifyBug(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.reason).toContain("failure");
  });

  it("abstains (does not comment or reopen) when CI runs cannot be queried", () => {
    const result = verifyBug(depsThatThrowOnRuns());

    expect(result.verified).toBe(false);
    expect(result.reason).toBe("Could not verify — CI unavailable");
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  // Sibling of verifyCiFix's #4246 zero-completed-runs fix above — same
  // missing-data-is-not-a-regression invariant.
  it("abstains (does not comment or reopen) when no completed CI run is found", () => {
    const result = verifyBug(depsWithRuns([]));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("scopes the workflow-run query to the CI workflow, not all workflows on main", () => {
    let capturedArgs = null;
    const deps = {
      listWorkflowRuns: (args) => {
        capturedArgs = args;
        return [{ status: "completed", conclusion: "success" }];
      },
      readJson: () => {
        throw new Error("readJson should not be called by this verifier");
      },
    };

    verifyBug(deps);

    expect(capturedArgs).toContain("--workflow");
    expect(capturedArgs[capturedArgs.indexOf("--workflow") + 1]).toBe("CI");
  });

  // #3538 sibling of verifyCiFix's #6659 fix: rapid successive
  // automation-authored pushes to `main` get their CI run cancelled by
  // GitHub's own concurrency group, superseded by the next push's run —
  // not a code failure. `latestCompleted` used to accept any `completed`
  // status regardless of conclusion, so a cancelled run read as a
  // definite "not verified" and reopened an already-fixed `bug` issue.
  it("abstains (does not comment or reopen) when the only completed run was cancelled by concurrency", () => {
    const runs = [{ status: "completed", conclusion: "cancelled" }];
    const result = verifyBug(depsWithRuns(runs));

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });

  it("skips past a leading cancelled run to the latest real success/failure", () => {
    const runs = [
      { status: "completed", conclusion: "cancelled" },
      { status: "completed", conclusion: "success" },
    ];
    const result = verifyBug(depsWithRuns(runs));

    expect(result.verified).toBe(true);
  });

  it("reproduces the false-positive shape: a bug-labeled issue with clean CI-workflow history must not be reopened by a dip in unrelated-workflow noise", () => {
    // Mirrors the verifyCiFix regression test above — same false-positive
    // class (#4211/#4208), same fix, sibling verifier.
    const ciOnlyRuns = [{ status: "completed", conclusion: "success" }];
    const unscopedNoisyRuns = [{ status: "completed", conclusion: "failure" }]; // unrelated workflow noise
    const deps = {
      listWorkflowRuns: (args) => (args.includes("--workflow") ? ciOnlyRuns : unscopedNoisyRuns),
      readJson: () => {
        throw new Error("readJson should not be called by this verifier");
      },
    };

    const result = verifyBug(deps);

    expect(result.verified).toBe(true);
    expect(result.reason).toContain("passed after fix merged");
  });
});

// ---------------------------------------------------------------------------
// verifyIssue routing threads deps through to the matching verifier.
// ---------------------------------------------------------------------------

describe("verifyIssue — routes injected deps to the matching verifier", () => {
  it("routes ci-fix through verifyCiFix using injected deps", () => {
    const runs = Array(10).fill({ status: "completed", conclusion: "success" });
    const result = verifyIssue(issueWith("ci-fix"), depsWithRuns(runs));

    expect(result.verified).toBe(true);
  });

  it("routes acmm through verifyAcmm using injected deps", () => {
    const state = { currentLevel: 1, checks: {} };
    const result = verifyIssue(issueWith("acmm"), depsWithJson(state));

    expect(result.confidence).toBe("low");
  });

  // #4216: an implement-queue review-gate issue that merely carried a stray
  // `audit` label (it was never an actual site-audit finding) got routed
  // through verifyAudit anyway, hit the same "Lighthouse inventory not
  // available" branch as #4207, and was reopened. Fixed by the same
  // confidence: "skip" change verified above — routing an `audit`-labeled
  // issue to verifyAudit is safe now regardless of whether it's a genuine
  // Lighthouse finding, because "no inventory" always abstains rather than
  // acting.
  it("routes audit through verifyAudit and abstains when Lighthouse data is unavailable, even for a stray audit label (#4216)", () => {
    const result = verifyIssue(issueWith("audit"), depsThatThrowOnRead());

    expect(result.verified).toBe(false);
    expect(result.confidence).toBe("skip");
    expect(shouldActOnResult(result)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// queryClosedIssuesWithSensorLabels — injected `listIssues`, zero real `gh`
// calls.
//
// #3937: an auth failure (Claude Code Remote's REST fallback token isn't
// valid for direct api.github.com calls) must be distinguishable from a
// legitimately empty result set, instead of both collapsing to the same
// `safe(..., [])`-swallowed "nothing to verify" shape.
// ---------------------------------------------------------------------------

describe("queryClosedIssuesWithSensorLabels", () => {
  const now = new Date("2026-08-07T12:00:00Z");
  const withinWindow = "2026-08-07T00:00:00Z"; // 12h before `now`
  const outsideWindow = "2026-08-01T00:00:00Z"; // 6 days before `now`

  it("filters to closed, in-window issues carrying a sensor label", () => {
    const issues = [
      { number: 1, closedAt: withinWindow, labels: [{ name: "ci-fix" }] },
      { number: 2, closedAt: outsideWindow, labels: [{ name: "ci-fix" }] }, // too old
      { number: 3, closedAt: withinWindow, labels: [{ name: "unrelated" }] }, // no sensor label
      { number: 4, closedAt: null, labels: [{ name: "ci-fix" }] }, // still open
    ];

    const result = queryClosedIssuesWithSensorLabels(() => issues, {
      lookbackHours: 48,
      sensorLabels: ["ci-fix"],
      now,
    });

    expect(result.ok).toBe(true);
    expect(result.issues.map((i) => i.number)).toEqual([1]);
  });

  it("returns ok:true with an empty array when the query legitimately finds nothing", () => {
    const result = queryClosedIssuesWithSensorLabels(() => [], {
      lookbackHours: 48,
      sensorLabels: ["ci-fix"],
      now,
    });

    expect(result).toEqual({ ok: true, issues: [] });
  });

  it("returns ok:false with a distinguishable reason when the query throws (e.g. auth failure)", () => {
    const result = queryClosedIssuesWithSensorLabels(
      () => {
        throw new GhAuthError("GET", "/repos/o/r/issues", 401, "Bad credentials");
      },
      { lookbackHours: 48, sensorLabels: ["ci-fix"], now }
    );

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/auth/i);
  });
});
