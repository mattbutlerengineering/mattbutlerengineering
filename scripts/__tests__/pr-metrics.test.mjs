import { describe, it, expect } from "vitest";
import { buildAcceptanceEntry, fetchClosedPrsInRange, filterPrsInWindow } from "../pr-metrics.mjs";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr } from "../../plugins/acmm/scripts/agent-pr.js";

/**
 * Regression tests for #5012: `pr-metrics.mjs` carried its own four-branch-
 * regex-plus-has-pr copy of "is this an AI-authored PR" that omitted the
 * `agent-authored` label leg entirely — the repo's canonical predicate lives
 * in `plugins/acmm/scripts/agent-pr.js`'s `isAgentPr` (#6380; ai-audit.yml now
 * calls it through `scripts/select-ai-prs.mjs`). This
 * file pins `pr-metrics.mjs` to that shared predicate rather than a
 * hand-maintained third copy.
 */

/** @typedef {{ number: number, state: string, headRefName: string, mergedAt: string|null, closedAt: string|null, labels: Array<{ name: string }> }} PR */

/**
 * @param {number} number
 * @param {Partial<Omit<PR, "number" | "labels">> & { labels?: string[] }} [opts]
 * @returns {PR}
 */
const pr = (
  number,
  {
    labels = [],
    headRefName = "some/branch",
    mergedAt = null,
    state = "OPEN",
    closedAt = null,
  } = {}
) => ({
  number,
  state,
  headRefName,
  mergedAt,
  closedAt,
  labels: labels.map((name) => ({ name })),
});

describe("buildAcceptanceEntry AI-PR identification", () => {
  it("counts a PR carrying only the agent-authored label as AI-authored", () => {
    const prs = [
      pr(1, {
        labels: ["agent-authored"],
        headRefName: "fix/something",
        mergedAt: "2026-06-01T00:00:00Z",
        state: "MERGED",
        closedAt: "2026-06-01T00:00:00Z",
      }),
    ];
    const entry = buildAcceptanceEntry(prs, 30, "2026-06-10");
    expect(entry.total_ai_prs).toBe(1);
    expect(entry.merged).toBe(1);
  });

  it("counts a PR matching a known worker branch prefix as AI-authored", () => {
    const prs = [
      pr(2, {
        headRefName: "worktree-agent-abc123",
        mergedAt: "2026-06-01T00:00:00Z",
        state: "MERGED",
        closedAt: "2026-06-01T00:00:00Z",
      }),
    ];
    const entry = buildAcceptanceEntry(prs, 30, "2026-06-10");
    expect(entry.total_ai_prs).toBe(1);
    expect(entry.merged).toBe(1);
  });

  it("agrees with the canonical predicate: has-pr metrics automation is not agent work", () => {
    const metricsPr = pr(3, {
      labels: ["has-pr"],
      headRefName: "automation/pr-acceptance-metrics",
      mergedAt: "2026-06-01T00:00:00Z",
      state: "MERGED",
      closedAt: "2026-06-01T00:00:00Z",
    });
    expect(isAgentPr(metricsPr)).toBe(false);
    const entry = buildAcceptanceEntry([metricsPr], 30, "2026-06-10");
    expect(entry.total_ai_prs).toBe(0);
  });

  it("excludes a human PR with no agent-authored/has-pr label and no worker branch", () => {
    const prs = [
      pr(4, {
        headRefName: "fix/typo",
        mergedAt: "2026-06-01T00:00:00Z",
        state: "MERGED",
        closedAt: "2026-06-01T00:00:00Z",
      }),
    ];
    const entry = buildAcceptanceEntry(prs, 30, "2026-06-10");
    expect(entry.total_ai_prs).toBe(0);
    expect(entry.acceptance_rate).toBeNull();
  });

  it("computes acceptance_rate from merged vs. closed-without-merge AI PRs", () => {
    const prs = [
      pr(5, {
        labels: ["agent-authored"],
        mergedAt: "2026-06-01T00:00:00Z",
        state: "MERGED",
        closedAt: "2026-06-01T00:00:00Z",
      }),
      pr(6, {
        labels: ["agent-authored"],
        mergedAt: null,
        state: "CLOSED",
        closedAt: "2026-06-02T00:00:00Z",
      }),
    ];
    const entry = buildAcceptanceEntry(prs, 30, "2026-06-10");
    expect(entry.total_ai_prs).toBe(2);
    expect(entry.merged).toBe(1);
    expect(entry.rejected).toBe(1);
    expect(entry.acceptance_rate).toBe(0.5);
  });

  it("carries window_days and date through unchanged", () => {
    const entry = buildAcceptanceEntry([], 90, "2026-06-10");
    expect(entry.window_days).toBe(90);
    expect(entry.date).toBe("2026-06-10");
  });
});

describe("fetchClosedPrsInRange (#10399)", () => {
  const searchOf = (args) => args[args.indexOf("--search") + 1];
  const fakeClient = (respond) => {
    const calls = [];
    return {
      calls,
      pr: {
        list: (args) => {
          calls.push(args);
          return respond(searchOf(args));
        },
      },
    };
  };
  const many = (n, start = 1) => Array.from({ length: n }, (_, i) => pr(start + i));

  it("scopes the query to the window with a date range search", () => {
    const client = fakeClient(() => many(3));
    const out = fetchClosedPrsInRange(client, "2026-11-01", "2026-11-28", 10);
    expect(out).toHaveLength(3);
    expect(client.calls).toHaveLength(1);
    expect(searchOf(client.calls[0])).toBe("closed:2026-11-01..2026-11-28");
    expect(client.calls[0]).toContain("10");
  });

  it("splits a range whose result count hits the limit instead of returning a short count", () => {
    const client = fakeClient((s) => {
      if (s === "closed:2026-11-01..2026-11-04") return many(4);
      if (s === "closed:2026-11-01..2026-11-02") return many(2, 1);
      return many(2, 3);
    });
    const out = fetchClosedPrsInRange(client, "2026-11-01", "2026-11-04", 4);
    expect(out.map((p) => p.number).sort()).toEqual([1, 2, 3, 4]);
    // Pin the halves: a gap or overlap at the midpoint would still dedupe to [1..4].
    expect(client.calls.map(searchOf)).toEqual([
      "closed:2026-11-01..2026-11-04",
      "closed:2026-11-01..2026-11-02",
      "closed:2026-11-03..2026-11-04",
    ]);
  });

  it("throws when a single day reaches the limit", () => {
    const client = fakeClient(() => many(4));
    expect(() => fetchClosedPrsInRange(client, "2026-11-01", "2026-11-01", 4)).toThrow(/truncated/);
  });
});

describe("filterPrsInWindow", () => {
  it("keeps only PRs whose terminal event falls within the window", () => {
    const sinceMs = new Date("2026-06-01T00:00:00Z").getTime();
    const prs = [
      pr(1, { mergedAt: "2026-06-05T00:00:00Z", state: "MERGED" }),
      pr(2, { mergedAt: "2026-05-01T00:00:00Z", state: "MERGED" }), // before window
      pr(3, { state: "OPEN" }), // no terminal event — excluded
    ];
    expect(filterPrsInWindow(prs, sinceMs).map((p) => p.number)).toEqual([1]);
  });
});
