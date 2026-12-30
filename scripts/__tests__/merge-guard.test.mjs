import { describe, expect, it } from "vitest";
import {
  decideMerge,
  evaluateMergeGuard,
  makeRequiredChecksReader,
  sharedInvariantMatches,
} from "../merge-guard.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const GREEN = { state: "green", reason: "CI Gate succeeded" };

describe("decideMerge", () => {
  it("allows green CI Gate on the current head with a tier label", () => {
    const d = decideMerge({
      gate: GREEN,
      labels: ["tier:trivial"],
      headSha: SHA,
      gateSha: SHA,
    });
    expect(d.allow).toBe(true);
  });

  it("allows a blocking tier label too: any tier:* means classified", () => {
    const d = decideMerge({ gate: GREEN, labels: ["tier:sensitive"], headSha: SHA, gateSha: SHA });
    expect(d.allow).toBe(true);
  });

  it.each(["gate-missing", "gate-unattributed", "failed", "pending", "unknown"])(
    "refuses when the gate state is %s",
    (state) => {
      const d = decideMerge({
        gate: { state, reason: "x" },
        labels: ["tier:trivial"],
        headSha: SHA,
        gateSha: SHA,
      });
      expect(d.allow).toBe(false);
      expect(d.reason).toContain(state);
    }
  );

  it("refuses a PR held with needs-review, however green (#13854)", () => {
    const d = decideMerge({
      gate: GREEN,
      labels: ["tier:trivial", "needs-review"],
      headSha: SHA,
      gateSha: SHA,
      agentAuthored: true,
      verdict: "pass",
    });
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("needs-review");
  });

  it("refuses when no tier:* label is present", () => {
    const d = decideMerge({ gate: GREEN, labels: ["has-pr"], headSha: SHA, gateSha: SHA });
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/tier/);
  });

  it("refuses when the gate was evaluated on a different SHA than the head", () => {
    const d = decideMerge({
      gate: GREEN,
      labels: ["tier:trivial"],
      headSha: SHA,
      gateSha: OTHER_SHA,
    });
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/head/);
  });

  it("refuses when either SHA is missing", () => {
    expect(decideMerge({ gate: GREEN, labels: ["tier:trivial"], headSha: SHA }).allow).toBe(false);
    expect(decideMerge({ gate: GREEN, labels: ["tier:trivial"], gateSha: SHA }).allow).toBe(false);
  });

  it("refuses on missing or malformed input rather than throwing", () => {
    expect(decideMerge({}).allow).toBe(false);
    expect(decideMerge({ gate: null, labels: null }).allow).toBe(false);
  });
});

describe("evaluateMergeGuard", () => {
  const view = (rollup, labels, head = SHA) => ({
    viewPr: () => ({ statusCheckRollup: rollup, headRefOid: head, labels }),
    fetchCheckRuns: () => [],
    fetchRequiredChecks: () => ({ "Hospitality E2E": "success", actionlint: "success" }),
    fetchCommitMessages: () => [],
  });

  it("allows a green rollup with a tier label", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    expect((await evaluateMergeGuard("1", view(rollup, ["tier:trivial"]))).allow).toBe(true);
  });

  it("refuses a green PR that carries the needs-review hold (#13854)", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const d = await evaluateMergeGuard("1", view(rollup, ["tier:trivial", "needs-review"]));
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("needs-review");
  });

  // #13857: a hold on a linked issue holds the PR too (/ship-pr, implement-queue).
  const linked = (fetchIssueLabels, body = "Closes #42") => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const deps = view(rollup, ["tier:trivial"]);
    const viewPr = () => ({ ...deps.viewPr(), body });
    return evaluateMergeGuard("1", { ...deps, viewPr, fetchIssueLabels });
  };

  it("refuses when an issue the PR closes is held with needs-review", async () => {
    const d = await linked((n) => (n === 42 ? ["needs-review"] : []));
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("#42");
  });

  // GitHub closes #42 here, so a comment marker in the body must not hide it.
  it("still holds when an unclosed comment marker precedes the reference", async () => {
    const d = await linked(() => ["needs-review"], "Skips `<!--` markers.\n\nCloses #42");
    expect(d.allow).toBe(false);
  });

  it("allows when the closed issue is not held", async () => {
    expect((await linked(() => ["area:infra"])).allow).toBe(true);
  });

  it("does not allow a merge when the closed issue's labels cannot be read", async () => {
    await expect(
      linked(() => {
        throw new Error("HTTP 500");
      })
    ).rejects.toThrow("HTTP 500");
  });

  // Branch protection lets an admin token through, so the guard is what enforces these (#15226).
  it.each([
    ["Hospitality E2E", "pending"],
    ["Hospitality E2E", "failure"],
    ["Hospitality E2E", undefined],
    ["actionlint", "failure"],
    ["actionlint", undefined],
  ])("refuses while required check %s is %s, though CI Gate is green", async (name, state) => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const read = [];
    const d = await evaluateMergeGuard("1", {
      ...view(rollup, ["tier:trivial"]),
      fetchRequiredChecks: (sha) => {
        read.push(sha);
        return { "Hospitality E2E": "success", actionlint: "success", [name]: state };
      },
    });
    expect(d).toEqual({
      allow: false,
      reason: `required check ${name} is ${state ?? "missing"} on ${SHA}`,
    });
    expect(read).toEqual([SHA]);
  });

  // GitHub holds an armed PR until the required checks pass, and nothing re-asks after E2E.
  it("arms auto-merge while E2E is still running", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const deps = {
      ...view(rollup, ["tier:trivial"]),
      fetchRequiredChecks: () => ({ "Hospitality E2E": "pending" }),
    };
    expect((await evaluateMergeGuard("1", deps, { armOnly: true })).allow).toBe(true);
    expect((await evaluateMergeGuard("1", deps)).allow).toBe(false);
  });

  it("refuses an empty rollup as gate-missing", async () => {
    const d = await evaluateMergeGuard("1", view([], ["tier:trivial"]));
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("gate-missing");
  });

  it("refuses when --sha is not the current head", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const d = await evaluateMergeGuard("1", view(rollup, ["tier:trivial"]), {
      expectedSha: OTHER_SHA,
    });
    expect(d.allow).toBe(false);
  });

  it("refuses a behind PR touching shared-invariant paths and allows up-to-date or ordinary PRs", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const makeDeps = (behindBy, files) => ({
      ...view(rollup, ["tier:trivial"]),
      fetchBehindBy: () => behindBy,
      fetchFiles: () => files,
    });

    const blocked = await evaluateMergeGuard(
      "1",
      makeDeps(2, ["docs/adr/ADR-074-example.md", "apps/hospitality/src/pages/TimelinePage.tsx"])
    );
    expect(blocked.allow).toBe(false);
    expect(blocked.reason).toContain("behind main by 2");
    expect(blocked.reason).toContain("docs/adr/ADR-074-example.md");

    const unknownBehind = await evaluateMergeGuard("1", makeDeps(null, ["docs/adr/ADR-074.md"]));
    expect(unknownBehind.allow).toBe(false);
    expect(unknownBehind.reason).toContain("could not determine");

    const upToDate = await evaluateMergeGuard("1", makeDeps(0, ["docs/adr/ADR-074.md"]));
    expect(upToDate.allow).toBe(true);

    const ordinary = await evaluateMergeGuard(
      "1",
      makeDeps(3, ["apps/hospitality/src/pages/TimelinePage.tsx"])
    );
    expect(ordinary.allow).toBe(true);
  });
});

describe("sharedInvariantMatches (#13178)", () => {
  it("matches every shared-invariant surface and ignores ordinary feature files", () => {
    const matched = sharedInvariantMatches([
      "docs/adr/ADR-074-visual-regression.md",
      "scripts/run-repo-audit.mjs",
      "scripts/check-visual-regression.mjs",
      "apps/hospitality/e2e/api-mocks.ts",
      "packages/api-client/src/time-upgrades.ts",
      "packages/rialto/src/motion/AnimatedNumber.tsx",
      "packages/types/src/time-upgrade.ts",
      "knip.jsonc",
      ".github/workflows/ci.yml",
      "apps/hospitality/src/pages/TimelinePage.tsx",
      "docs/adr/ADR-074-visual-regression.md",
    ]);
    expect(matched).toEqual(
      [
        ".github/workflows/ci.yml",
        "apps/hospitality/e2e/api-mocks.ts",
        "docs/adr/ADR-074-visual-regression.md",
        "knip.jsonc",
        "packages/api-client/src/time-upgrades.ts",
        "packages/rialto/src/motion/AnimatedNumber.tsx",
        "packages/types/src/time-upgrade.ts",
        "scripts/check-visual-regression.mjs",
        "scripts/run-repo-audit.mjs",
      ].sort()
    );
  });
});

describe("evaluateMergeGuard: CI fix evidence (ADR-082)", () => {
  const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
  const deps = (body, files) => ({
    viewPr: () => ({
      statusCheckRollup: rollup,
      headRefOid: SHA,
      labels: ["tier:trivial"],
      title: "fix(ci): unbreak main",
      body,
    }),
    fetchCheckRuns: () => [],
    fetchRequiredChecks: () => ({ "Hospitality E2E": "success", actionlint: "success" }),
    fetchCommitMessages: () => [],
    fetchIssueLabels: () => [],
    fetchPresentFiles: () => files,
  });

  it("refuses a CI fix with no root cause, even on green CI", async () => {
    const d = await evaluateMergeGuard("1", deps("Fixed it.", []));
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("ci-root-cause");
  });

  it("allows a CI fix with a root cause and a changed guard", async () => {
    const body = "ci-root-cause: stale pin\nci-guard: scripts/__tests__/a.test.mjs";
    const d = await evaluateMergeGuard("1", deps(body, ["scripts/__tests__/a.test.mjs"]));
    expect(d.allow).toBe(true);
  });
});

describe("sharedInvariantMatches: KB pages (ADR-082)", () => {
  it("requires a PR touching a KB page to be up to date with main", () => {
    expect(sharedInvariantMatches(["docs/kb/page.md"])).toEqual(["docs/kb/page.md"]);
  });
});

describe("makeRequiredChecksReader (#15226)", () => {
  const reader = (statuses, runs) =>
    makeRequiredChecksReader(([, path]) =>
      JSON.stringify(path.includes("/status?") ? { statuses } : { check_runs: runs })
    );
  const E2E_OK = [{ context: "Hospitality E2E", state: "success" }];
  const LINT_OK = { status: "completed", conclusion: "success" };

  it("reads both checks as success", () => {
    expect(reader(E2E_OK, [LINT_OK, LINT_OK])(SHA)).toEqual({
      "Hospitality E2E": "success",
      actionlint: "success",
    });
  });

  it("reports a pending status and an unfinished run", () => {
    const read = reader(
      [{ context: "Hospitality E2E", state: "pending" }],
      [{ status: "in_progress", conclusion: null }]
    );
    expect(read(SHA)).toEqual({ "Hospitality E2E": "pending", actionlint: "in_progress" });
  });

  it("reports the run that did not succeed when a head has several", () => {
    const failed = { status: "completed", conclusion: "failure" };
    expect(reader(E2E_OK, [LINT_OK, failed])(SHA).actionlint).toBe("failure");
  });

  // Reopening a PR cancels the first run and leaves it on the same head.
  it("ignores a cancelled run only when another run succeeded", () => {
    const cancelled = { status: "completed", conclusion: "cancelled" };
    expect(reader(E2E_OK, [cancelled, LINT_OK])(SHA).actionlint).toBe("success");
    expect(reader(E2E_OK, [cancelled])(SHA).actionlint).toBe("cancelled");
  });

  it("reports nothing for checks that never ran", () => {
    expect(reader([], [])(SHA)).toEqual({ "Hospitality E2E": undefined, actionlint: undefined });
  });

  it("throws on an unreadable answer, which the CLI turns into a refusal", () => {
    expect(() => makeRequiredChecksReader(() => "{}")(SHA)).toThrow();
  });
});
