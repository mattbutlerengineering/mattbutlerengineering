import { describe, it, expect, vi } from "vitest";
import {
  closesIssue,
  decideStaleInProgress,
  fetchOpenPrs,
  runStaleInProgress,
} from "../stale-in-progress.mjs";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const H = 3_600_000;
const STALE_MS = 2 * H;
const at = (msAgo) => new Date(NOW - msAgo).toISOString();

const issue = (o = {}) => ({
  number: 7,
  title: "t",
  updatedAt: at(5 * H),
  labels: [{ name: "in-progress" }],
  ...o,
});
const pr = (o = {}) => ({ number: 70, body: "Closes #7", updatedAt: at(10 * H), ...o });

describe("closesIssue", () => {
  it("matches closing keywords", () => {
    for (const k of ["Closes", "closes", "Fixes", "resolved", "Close"]) {
      expect(closesIssue(`${k} #7`, 7)).toBe(true);
    }
  });
  it("ignores bare mentions and other numbers", () => {
    expect(closesIssue("see #7", 7)).toBe(false);
    expect(closesIssue("Closes #77", 7)).toBe(false);
    expect(closesIssue(null, 7)).toBe(false);
  });
});

describe("decideStaleInProgress", () => {
  const d = (i, prs) => decideStaleInProgress({ issue: i, prs, now: NOW, staleMs: STALE_MS });

  it("recently updated issue is left alone", () => {
    expect(d(issue({ updatedAt: at(H) }), [])).toEqual({ action: "skip", reason: "active" });
  });
  it("old open closing PR -> has-pr, never ready", () => {
    expect(d(issue(), [pr()]).action).toBe("has-pr");
  });
  it("PR that only mentions the issue does not count", () => {
    expect(d(issue(), [pr({ body: "related to #7" })]).action).toBe("ready");
  });
  it("recent mention-only PR (Part of / Refs) protects the issue", () => {
    expect(d(issue(), [pr({ body: "Part of #7", updatedAt: at(H) })])).toEqual({
      action: "skip",
      reason: "PR #70 mentions it and is recent",
    });
  });
  it("qualified and URL closing forms count", () => {
    const x = (body) =>
      decideStaleInProgress({
        issue: issue(),
        prs: [pr({ body })],
        now: NOW,
        staleMs: STALE_MS,
        repo: "o/r",
      }).action;
    expect(x("Closes o/r#7")).toBe("has-pr");
    expect(x("Fixes https://github.com/o/r/issues/7")).toBe("has-pr");
    expect(x("Closes other/repo#7")).toBe("ready");
  });
  it("tracking issue is never moved to ready", () => {
    expect(d(issue({ labels: [{ name: "in-progress" }, { name: "tracking" }] }), []).action).toBe(
      "skip"
    );
  });
  it.each(["ready-for-human", "needs-human"])(
    "an issue waiting for a person (%s) is never handed back to the queue (#15010)",
    (label) => {
      const waiting = issue({ labels: [{ name: "in-progress" }, { name: label }] });
      expect(d(waiting, []).action).toBe("skip");
    }
  );
  it("no PR and stale -> ready", () => {
    expect(d(issue(), []).action).toBe("ready");
  });
  it("failed PR lookup (null) leaves labels unchanged", () => {
    expect(d(issue(), null).action).toBe("skip");
  });
});

describe("fetchOpenPrs", () => {
  it("reads REST `updated_at`, so a recent mention-only PR protects the issue", () => {
    const page = [{ number: 70, title: "t", body: "Part of #7", updated_at: at(H) }];
    const prs = fetchOpenPrs(() => JSON.stringify([page]), "o/r");
    const decision = decideStaleInProgress({
      issue: issue(),
      prs,
      now: NOW,
      staleMs: STALE_MS,
      repo: "o/r",
    });
    expect(decision.action).toBe("skip");
  });
});

describe("runStaleInProgress", () => {
  it("applies decisions through injected callbacks", async () => {
    const toReady = vi.fn();
    const toHasPr = vi.fn();
    const res = await runStaleInProgress({
      issues: [issue({ number: 1 }), issue({ number: 2 })],
      listOpenPrs: async () => [pr({ body: "Fixes #2" })],
      toReady,
      toHasPr,
      now: NOW,
      staleMs: STALE_MS,
      dryRun: false,
    });
    expect(toReady).toHaveBeenCalledWith(1);
    expect(toHasPr).toHaveBeenCalledWith(2);
    expect(res).toEqual({ ready: 1, hasPr: 1, lookupFailed: false });
  });
  it("PR lookup throwing changes nothing", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const toReady = vi.fn();
    const toHasPr = vi.fn();
    await runStaleInProgress({
      issues: [issue()],
      listOpenPrs: async () => {
        throw new Error("boom");
      },
      toReady,
      toHasPr,
      now: NOW,
      staleMs: STALE_MS,
      dryRun: false,
    });
    expect(toReady).not.toHaveBeenCalled();
    expect(toHasPr).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("PR lookup failed"));
    logSpy.mockRestore();
  });
  it("logs the lookup error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await runStaleInProgress({
      issues: [issue()],
      listOpenPrs: async () => {
        throw new Error("HTTP 502");
      },
      toReady: vi.fn(),
      toHasPr: vi.fn(),
      now: NOW,
      staleMs: STALE_MS,
      dryRun: false,
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("HTTP 502"));
    error.mockRestore();
  });
  it("reports lookupFailed so the job can fail", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await runStaleInProgress({
      issues: [issue()],
      listOpenPrs: async () => {
        throw new Error("boom");
      },
      toReady: vi.fn(),
      toHasPr: vi.fn(),
      now: NOW,
      staleMs: STALE_MS,
      dryRun: false,
    });
    expect(res.lookupFailed).toBe(true);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("PR lookup failed"));
    logSpy.mockRestore();
  });
  it("dry run changes nothing", async () => {
    const toReady = vi.fn();
    await runStaleInProgress({
      issues: [issue()],
      listOpenPrs: async () => [],
      toReady,
      toHasPr: vi.fn(),
      now: NOW,
      staleMs: STALE_MS,
      dryRun: true,
    });
    expect(toReady).not.toHaveBeenCalled();
  });
});
