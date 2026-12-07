import { describe, it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendTelemetryRow, readTelemetryRows } from "../queue-telemetry-store.mjs";
import { readMergedPrsRest } from "../collect-queue-telemetry-from-github.mjs";
import { runReconcile } from "../reconcile-queue-telemetry.mjs";
import { reviewCoverage } from "../collect-queue-efficiency.mjs";

const restPr = (over = {}) => ({
  number: 11119,
  head: { ref: "fix/issue-10818-heartbeat-rest" },
  user: { login: "mattbutlerengineering" },
  body: "Closes #10818",
  labels: [{ name: "agent-authored" }],
  created_at: "2026-12-06T21:00:00Z",
  updated_at: "2026-12-06T22:23:00Z",
  merged_at: "2026-12-06T22:22:00Z",
  ...over,
});

/** A throwaway repo root holding a real telemetry sink. */
function tempSink(rows = []) {
  const root = mkdtempSync(join(tmpdir(), "reconcile-backfill-"));
  mkdirSync(join(root, ".metrics-data"));
  const io = { root };
  rows.forEach((row) => appendTelemetryRow(row, io));
  return { io, rows: () => readTelemetryRows(io) };
}

const reviewedFacts = {
  state: "MERGED",
  mergedAt: "2026-12-06T22:22:00Z",
  commitCount: 1,
  ciGateFirstPass: true,
  reviewerVerdict: "pass",
};

describe("readMergedPrsRest", () => {
  const SINCE = "2026-11-30";

  it("maps REST pulls to the collector's PR shape and drops unmerged or older PRs", () => {
    const exec = () =>
      JSON.stringify([
        restPr(),
        restPr({ number: 2, merged_at: null }),
        restPr({ number: 3, merged_at: "2026-11-20T00:00:00Z" }),
      ]);
    expect(readMergedPrsRest(SINCE, exec)).toEqual([
      {
        number: 11119,
        headRefName: "fix/issue-10818-heartbeat-rest",
        author: { login: "mattbutlerengineering" },
        body: "Closes #10818",
        labels: [{ name: "agent-authored" }],
        createdAt: "2026-12-06T21:00:00Z",
        mergedAt: "2026-12-06T22:22:00Z",
      },
    ]);
  });

  it("pages over REST until a page reaches back past the window", () => {
    const full = Array.from({ length: 100 }, (_, i) => restPr({ number: i + 1 }));
    const last = [restPr({ number: 500 }), restPr({ number: 501, updated_at: "2026-11-01" })];
    const exec = vi
      .fn()
      .mockReturnValueOnce(JSON.stringify(full))
      .mockReturnValueOnce(JSON.stringify(last));
    expect(readMergedPrsRest(SINCE, exec)).toHaveLength(102);
    expect(exec).toHaveBeenCalledTimes(2);
    const [cmd, args, opts] = exec.mock.calls[1];
    expect(cmd).toBe("gh");
    expect(args[0]).toBe("api");
    expect(args[1]).toContain("state=closed");
    expect(args[1]).toContain("page=2");
    // 100 REST PR objects run to megabytes, over execFileSync's 1 MiB default.
    expect(opts.maxBuffer).toBeGreaterThanOrEqual(64 * 1024 * 1024);
  });

  it("throws on a non-array response instead of reading it as no PRs", () => {
    const exec = () => JSON.stringify({ message: "Bad credentials" });
    expect(() => readMergedPrsRest(SINCE, exec)).toThrow(/unexpected response/);
  });
});

describe("runReconcile backfills merged PRs that have no row yet (#10536)", () => {
  const now = new Date("2026-12-07T01:52:00Z");
  const mergedPr = {
    number: 11119,
    headRefName: "fix/issue-10818-heartbeat-rest",
    author: { login: "mattbutlerengineering" },
    body: "Closes #10818",
    labels: [{ name: "agent-authored" }],
    createdAt: "2026-12-06T21:00:00Z",
    mergedAt: "2026-12-06T22:22:00Z",
  };

  it("counts a posted verdict for a PR merged since the last collector run", () => {
    const sink = tempSink();
    const readPrs = vi.fn(() => [mergedPr]);

    runReconcile({ io: sink.io, readPrs, fetchPr: () => reviewedFacts, now });

    expect(readPrs).toHaveBeenCalledWith("2026-11-30");
    expect(sink.rows()).toMatchObject([
      { pr_number: 11119, issue_number: 10818, reviewer_verdict: "pass", merged: true },
    ]);
    expect(reviewCoverage([mergedPr], sink.rows()).coverage).toBe(1);
  });

  it("leaves a PR with no verdict comment uncovered, never inventing one", () => {
    const sink = tempSink();

    runReconcile({
      io: sink.io,
      readPrs: () => [mergedPr],
      fetchPr: () => ({ ...reviewedFacts, reviewerVerdict: null }),
      now,
    });

    expect(sink.rows()[0].reviewer_verdict).toBeNull();
    expect(sink.rows()[0].unknown_reasons.reviewer_verdict).toBe("no-verdict-comment");
    expect(reviewCoverage([mergedPr], sink.rows()).coverage).toBe(0);
  });

  it("adds no second row for a PR that already has one", () => {
    const sink = tempSink();
    const run = () =>
      runReconcile({ io: sink.io, readPrs: () => [mergedPr], fetchPr: () => reviewedFacts, now });

    expect(run().backfilled).toBe(1);
    expect(run().backfilled).toBe(0);
    expect(sink.rows()).toHaveLength(1);
  });

  it("still reconciles existing rows when the PR listing fails, and reports why", () => {
    const sink = tempSink([
      { issue_number: 1, pr_number: 2, merged: null, reviewer_verdict: null },
    ]);

    const result = runReconcile({
      io: sink.io,
      readPrs: () => {
        throw new Error("HTTP 502");
      },
      fetchPr: () => reviewedFacts,
      now,
    });

    expect(result.backfillError).toBe("HTTP 502");
    expect(sink.rows()).toMatchObject([{ pr_number: 2, reviewer_verdict: "pass" }]);
  });
});
