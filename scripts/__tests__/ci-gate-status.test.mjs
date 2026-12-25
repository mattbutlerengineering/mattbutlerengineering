import { describe, test, expect } from "vitest";

describe("ci-gate-status", () => {
  describe("classifyCiGateStatus", () => {
    test("#3969 repro: zero failures, zero pending, no CI Gate entry is NOT green", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      // Exact shape observed on PR #3968: the only check on the SHA was an
      // unrelated pull_request_target run — no `pull_request` runs fired at
      // all, so no "CI Gate" entry exists in the rollup. fail=0, pend=0.
      const rollup = [
        {
          __typename: "CheckRun",
          name: "Auto-merge Dependabot dev deps",
          status: "COMPLETED",
          conclusion: "SKIPPED",
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).not.toBe("green");
      expect(result.state).toBe("gate-missing");
    });

    test("gate present and SUCCESS -> green", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        {
          __typename: "CheckRun",
          name: "CI Gate",
          status: "COMPLETED",
          conclusion: "SUCCESS",
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("green");
    });

    test("gate present and FAILURE -> failed", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        {
          __typename: "CheckRun",
          name: "CI Gate",
          status: "COMPLETED",
          conclusion: "FAILURE",
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("failed");
    });

    test("gate present and still IN_PROGRESS -> pending", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        {
          __typename: "CheckRun",
          name: "CI Gate",
          status: "IN_PROGRESS",
          conclusion: null,
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("pending");
    });

    test("gate present and QUEUED -> pending", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        {
          __typename: "CheckRun",
          name: "CI Gate",
          status: "QUEUED",
          conclusion: null,
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("pending");
    });

    test("#3991 repro: no CI Gate entry but other checks still IN_PROGRESS -> pending, not gate-missing", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      // Exact shape observed live on PR #3990: CI Gate is the last job in
      // the run and hasn't reported yet, but several other jobs are still
      // running — proof CI is alive, not absent.
      const rollup = [
        {
          __typename: "CheckRun",
          name: "Dependency Sync",
          status: "IN_PROGRESS",
          conclusion: null,
        },
        { __typename: "CheckRun", name: "Lint", status: "IN_PROGRESS", conclusion: null },
        { __typename: "CheckRun", name: "Typecheck", status: "IN_PROGRESS", conclusion: null },
        {
          __typename: "CheckRun",
          name: "Architecture Audit",
          status: "IN_PROGRESS",
          conclusion: null,
        },
        { __typename: "CheckRun", name: "ADR check", status: "COMPLETED", conclusion: "SUCCESS" },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("pending");
      expect(result.state).not.toBe("gate-missing");
    });

    test("no CI Gate entry and all other checks COMPLETED -> gate-missing (#3968 shape preserved)", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        { __typename: "CheckRun", name: "ADR check", status: "COMPLETED", conclusion: "SUCCESS" },
        {
          __typename: "CheckRun",
          name: "tier-classifier",
          status: "COMPLETED",
          conclusion: "SUCCESS",
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("gate-missing");
    });

    // #4025 made ci.yml publish a commit *status* named "CI Gate" alongside
    // the check run, because commit statuses (unlike check runs) surface in
    // statusCheckRollup and in branch protection's required-check evaluation
    // regardless of which event produced them. A commit status arrives as a
    // GraphQL StatusContext, whose completion vocabulary is `state`
    // (StatusState: EXPECTED | PENDING | SUCCESS | FAILURE | ERROR) — it has
    // NO `status` and NO `conclusion`. The fixtures below are the shape
    // measured live off PR #4076's head SHA, not a hand-built hybrid.
    test("CI Gate as a real StatusContext (state, no status/conclusion) and SUCCESS -> green", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [
        {
          __typename: "StatusContext",
          context: "CI Gate",
          state: "SUCCESS",
          startedAt: "2026-08-11T02:14:37Z",
          targetUrl: "https://github.com/o/r/actions/runs/31451056532",
        },
      ];

      const result = classifyCiGateStatus(rollup);

      expect(result.state).toBe("green");
    });

    test.each([
      ["FAILURE", "failed"],
      ["ERROR", "failed"],
    ])("CI Gate StatusContext state=%s -> %s", async (state, expected) => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [{ __typename: "StatusContext", context: "CI Gate", state }];

      expect(classifyCiGateStatus(rollup).state).toBe(expected);
    });

    test.each([["PENDING"], ["EXPECTED"]])(
      "CI Gate StatusContext state=%s -> pending (never green)",
      async (state) => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [{ __typename: "StatusContext", context: "CI Gate", state }];

        expect(classifyCiGateStatus(rollup).state).toBe("pending");
      }
    );

    // Guards the direction that matters: a commit status must never be read
    // as green unless it genuinely succeeded.
    test("unknown StatusContext state -> failed, never green", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const rollup = [{ __typename: "StatusContext", context: "CI Gate", state: "WEIRD" }];

      expect(classifyCiGateStatus(rollup).state).toBe("failed");
    });

    test("empty rollup (no checks at all) -> gate-missing, not green", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const result = classifyCiGateStatus([]);

      expect(result.state).toBe("gate-missing");
    });

    test("missing/undefined rollup -> gate-missing (never throws)", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      expect(classifyCiGateStatus(undefined).state).toBe("gate-missing");
    });

    test("reason string is populated for every state", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

      const result = classifyCiGateStatus([]);

      expect(typeof result.reason).toBe("string");
      expect(result.reason.length).toBeGreaterThan(0);
    });

    // #4023: `statusCheckRollup` omits check runs produced by `workflow_dispatch`
    // (e.g. the `gate-missing` recovery in SKILL.md step 1). Confirmed on PRs
    // #4011/#4008 that a rollup-invisible-but-successful CI Gate does NOT
    // satisfy branch protection (gh pr merge --auto sat BLOCKED for 6+ minutes)
    // — so this must NOT classify as "green". It's a distinct, non-actionable
    // state: not mergeable, and re-dispatching cannot fix it either (the new
    // run is just as invisible to the rollup).
    describe("workflow_dispatch-produced CI Gate (head-SHA check-runs, #4023)", () => {
      test("rollup-has-gate: green is unaffected by an unused second argument", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" },
        ];
        // Even if head-SHA check-runs disagree, the rollup already has the
        // gate — GitHub's merge evaluation reads the rollup, so it wins.
        const checkRuns = [{ name: "CI Gate", status: "completed", conclusion: "failure" }];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("green");
      });

      test("rollup-missing-but-check-runs-has-gate: successful dispatch run -> gate-unattributed, not green", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "ADR check", status: "COMPLETED", conclusion: "SUCCESS" },
        ];
        const checkRuns = [
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "success",
            started_at: "2026-08-08T10:00:00Z",
            completed_at: "2026-08-08T10:05:00Z",
          },
        ];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).not.toBe("green");
        expect(result.state).not.toBe("gate-missing");
        expect(result.state).toBe("gate-unattributed");
        expect(result.reason).toMatch(/dispatch|not.*mergeable|absent from.*rollup/i);
      });

      test("both-missing: no gate in rollup and none in head-SHA check-runs -> gate-missing (#3969 case preserved)", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "CodeQL", status: "COMPLETED", conclusion: "SUCCESS" },
        ];
        const checkRuns = [{ name: "Trivy", status: "completed", conclusion: "success" }];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("gate-missing");
      });

      test("second argument defaults to [] when omitted -> gate-missing unaffected (backward compatible)", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "ADR check", status: "COMPLETED", conclusion: "SUCCESS" },
        ];

        const result = classifyCiGateStatus(rollup);

        expect(result.state).toBe("gate-missing");
      });

      test("duplicate check-runs: most recent by completed_at wins (newer failure not masked by older success)", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [];
        const checkRuns = [
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "success",
            started_at: "2026-08-08T09:00:00Z",
            completed_at: "2026-08-08T09:05:00Z",
          },
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "failure",
            started_at: "2026-08-08T10:00:00Z",
            completed_at: "2026-08-08T10:05:00Z",
          },
        ];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("gate-unattributed");
        expect(result.reason).toMatch(/failure/);
      });

      test("duplicate check-runs: most recent by completed_at wins (newer success not shadowed by older failure)", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [];
        const checkRuns = [
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "failure",
            started_at: "2026-08-08T09:00:00Z",
            completed_at: "2026-08-08T09:05:00Z",
          },
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "success",
            started_at: "2026-08-08T10:00:00Z",
            completed_at: "2026-08-08T10:05:00Z",
          },
        ];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("gate-unattributed");
        expect(result.reason).toMatch(/succeeded/);
      });

      test("duplicate check-runs resolve deterministically regardless of array order", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [];
        const newestFirst = [
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "success",
            started_at: "2026-08-08T10:00:00Z",
            completed_at: "2026-08-08T10:05:00Z",
          },
          {
            name: "CI Gate",
            status: "completed",
            conclusion: "failure",
            started_at: "2026-08-08T09:00:00Z",
            completed_at: "2026-08-08T09:05:00Z",
          },
        ];

        const result = classifyCiGateStatus(rollup, newestFirst);

        expect(result.state).toBe("gate-unattributed");
        expect(result.reason).toMatch(/succeeded/);
      });

      test("gate-unattributed must never be treated as green or as a re-dispatch trigger — reason says so", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [];
        const checkRuns = [{ name: "CI Gate", status: "completed", conclusion: "success" }];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("gate-unattributed");
        // The reason must be specific enough that a human reading CLI output
        // understands re-dispatching will not help.
        expect(result.reason.toLowerCase()).toContain("dispatch");
      });

      test("non-array second argument degrades to [] rather than throwing", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "ADR check", status: "COMPLETED", conclusion: "SUCCESS" },
        ];

        expect(() => classifyCiGateStatus(rollup, "not-an-array")).not.toThrow();
        expect(classifyCiGateStatus(rollup, "not-an-array").state).toBe("gate-missing");
      });
    });

    // #4028: a dispatch-produced CI Gate can be masked by an UNRELATED rollup
    // entry that never completes. Verified live against GitHub's GraphQL
    // schema (introspection of CheckStatusState / CheckConclusionState,
    // 2026-08-09): "ACTION_REQUIRED" is exclusively a `CheckConclusionState`
    // value, which GitHub only ever sets alongside `status: "COMPLETED"` —
    // so a rollup entry already reads as COMPLETED there and was never the
    // masking culprit. The rollup-visible analog of "parked, needs a human"
    // is `status: "WAITING"` (CheckStatusState's own description: "the
    // check suite or run is in waiting state") — GitHub's representation
    // for a check blocked on an external approval (e.g. an environment
    // protection rule) that will not resolve without one, unlike
    // IN_PROGRESS/QUEUED/REQUESTED which are actively progressing toward
    // COMPLETED on their own.
    describe("#4028: parked vs. genuinely in-flight rollup checks", () => {
      test("a WAITING (parked) rollup check does not mask a dispatch-produced CI Gate -> gate-unattributed", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        const rollup = [
          { __typename: "CheckRun", name: "CodeQL", status: "WAITING", conclusion: null },
        ];
        const checkRuns = [{ name: "CI Gate", status: "completed", conclusion: "success" }];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("gate-unattributed");
      });

      test("regression guard: a genuinely IN_PROGRESS rollup check still masks a dispatch-produced CI Gate -> pending, not a false gate-unattributed", async () => {
        const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");

        // Exact shape measured live on PR #4027 while its own CI was
        // healthily in flight: for most of a normal run the rollup has
        // ~29 other checks and no "CI Gate" entry yet (it's the last,
        // dependent job). Reordering the two branches naively would
        // classify every such PR as gate-unattributed the instant it had
        // ever been dispatched once — a false escalation on the happy
        // path. This must keep reporting "pending".
        const rollup = [
          { __typename: "CheckRun", name: "CodeQL", status: "IN_PROGRESS", conclusion: null },
        ];
        const checkRuns = [{ name: "CI Gate", status: "completed", conclusion: "success" }];

        const result = classifyCiGateStatus(rollup, checkRuns);

        expect(result.state).toBe("pending");
        expect(result.state).not.toBe("gate-unattributed");
      });
    });
  });

  describe("cloud REST-only mode (#8494)", () => {
    const run = (name, status, conclusion) => ({ name, status, conclusion });

    test("no rollup: CI Gate success check-run classifies green", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => [
          run("Build", "completed", "success"),
          run("CI Gate", "completed", "success"),
        ],
      });
      expect(result.state).toBe("green");
    });

    test("no rollup: failed CI Gate classifies failed", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => [run("CI Gate", "completed", "failure")],
      });
      expect(result.state).toBe("failed");
    });

    test("no rollup: other jobs running, no gate yet is pending", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => [run("Build", "in_progress", null)],
      });
      expect(result.state).toBe("pending");
    });

    test("no rollup: no check-runs at all is gate-missing", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => [],
      });
      expect(result.state).toBe("gate-missing");
    });

    test("no rollup and failed fetch is unknown", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => null,
      });
      expect(result.state).toBe("unknown");
    });

    test("isGraphqlBlocked matches the verbatim CCR error only", async () => {
      const { isGraphqlBlocked } = await import("../ci-gate-status.mjs");
      expect(
        isGraphqlBlocked(
          new Error("HTTP 403: GitHub GraphQL is not available from Claude Code sessions")
        )
      ).toBe(true);
      expect(isGraphqlBlocked(new Error("HTTP 404: Not Found"))).toBe(false);
    });
  });

  describe("fetch-error handling (#6290)", () => {
    const noGateRollup = [{ name: "Build", status: "COMPLETED", conclusion: "SUCCESS" }];

    test("check-runs fetch failure with no CI Gate classifies unknown, never gate-missing", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");
      const result = classifyCiGateStatus(noGateRollup, [], { checkRunsFetchFailed: true });
      expect(result.state).toBe("unknown");
    });

    test("evaluatePr surfaces a null fetch as unknown", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: noGateRollup, headRefOid: "abc" }),
        fetchCheckRuns: () => null,
      });
      expect(result.state).toBe("unknown");
    });

    test("evaluatePr with successful empty fetch is gate-missing", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: noGateRollup, headRefOid: "abc" }),
        fetchCheckRuns: () => [],
      });
      expect(result.state).toBe("gate-missing");
    });

    test("evaluatePr passes the head SHA and detects gate-unattributed", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const seen = [];
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: noGateRollup, headRefOid: "abc" }),
        fetchCheckRuns: (sha) => {
          seen.push(sha);
          return [{ name: "CI Gate", conclusion: "success", completed_at: "2026-01-01T00:00:00Z" }];
        },
      });
      expect(seen).toEqual(["abc"]);
      expect(result.state).toBe("gate-unattributed");
    });

    test("fetch failure does not mask a CI Gate present in the rollup", async () => {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");
      const result = classifyCiGateStatus(
        [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }],
        [],
        { checkRunsFetchFailed: true }
      );
      expect(result.state).toBe("green");
    });
  });

  describe("several CI Gate entries on one head (#13826)", () => {
    const T1 = "2026-01-01T00:00:00Z";
    const T2 = "2026-01-01T01:00:00Z";
    const gate = (conclusion, completedAt) => ({
      __typename: "CheckRun",
      name: "CI Gate",
      status: "COMPLETED",
      conclusion,
      completedAt,
    });
    const statusGate = (state, startedAt) => ({
      __typename: "StatusContext",
      context: "CI Gate",
      state,
      startedAt,
    });

    async function stateOf(...rollup) {
      const { classifyCiGateStatus } = await import("../ci-gate-status.mjs");
      const forward = classifyCiGateStatus(rollup, []).state;
      // Array order must never matter.
      expect(classifyCiGateStatus([...rollup].reverse(), []).state).toBe(forward);
      return forward;
    }

    test("newer success supersedes an older failure", async () => {
      expect(await stateOf(gate("FAILURE", T1), gate("SUCCESS", T2))).toBe("green");
    });

    test("newer success check run and status supersede an older failed check run", async () => {
      expect(
        await stateOf(gate("FAILURE", T1), gate("SUCCESS", T2), statusGate("SUCCESS", T2))
      ).toBe("green");
    });

    test("falls back to startedAt when completedAt is absent", async () => {
      const older = { ...gate("FAILURE"), startedAt: T1 };
      const newer = { ...gate("SUCCESS"), startedAt: T2 };
      expect(await stateOf(older, newer)).toBe("green");
    });

    test("newer failure after an older success is failed", async () => {
      expect(await stateOf(gate("SUCCESS", T1), gate("FAILURE", T2))).toBe("failed");
    });

    test("a tie between success and failure is failed", async () => {
      expect(await stateOf(gate("SUCCESS", T1), gate("FAILURE", T1))).toBe("failed");
    });

    test("any unfinished CI Gate run is pending, even beside a success", async () => {
      const running = { name: "CI Gate", status: "IN_PROGRESS", conclusion: null };
      expect(await stateOf(gate("SUCCESS", T2), running)).toBe("pending");
    });

    test("a pending CI Gate commit status is pending beside a successful run", async () => {
      expect(await stateOf(gate("SUCCESS", T2), statusGate("PENDING", T1))).toBe("pending");
    });

    test("a failure without a timestamp is never turned green", async () => {
      expect(await stateOf(gate("FAILURE"), gate("SUCCESS", T2))).toBe("failed");
    });

    test("a success without a timestamp does not supersede a failure", async () => {
      expect(await stateOf(gate("FAILURE", T1), gate("SUCCESS"))).toBe("failed");
    });

    test("a newer success commit status does not override a failed check run", async () => {
      // GitHub requires the latest check run AND the latest status to pass.
      expect(await stateOf(gate("FAILURE", T1), statusGate("SUCCESS", T2))).toBe("failed");
    });

    test("a failed commit status is failed despite a newer successful run", async () => {
      expect(await stateOf(statusGate("FAILURE", T1), gate("SUCCESS", T2))).toBe("failed");
    });

    test("cloud REST mode keeps timestamps so a newer success wins", async () => {
      const { evaluatePr } = await import("../ci-gate-status.mjs");
      const run = (conclusion, completed_at) => ({
        name: "CI Gate",
        status: "completed",
        conclusion,
        completed_at,
      });
      const result = evaluatePr("1", {
        viewPr: () => ({ statusCheckRollup: null, headRefOid: "abc" }),
        fetchCheckRuns: () => [run("failure", T1), run("success", T2)],
      });
      expect(result.state).toBe("green");
    });
  });
});
