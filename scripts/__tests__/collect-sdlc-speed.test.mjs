import { describe, it, expect } from "vitest";
import {
  classifyAuthor,
  percentile,
  summarizeSdlcSpeed,
  detectSdlcRegressions,
  MIN_CLASS_P90_SAMPLE,
  dedupeProposals,
  normalizePull,
  mergedWithin,
  normalizeCiRun,
  upsertSensorRow,
  selectBaseline,
  latestSdlcSpeedDate,
  isSdlcSpeedDue,
  isTransientGhFailure,
  gh,
} from "../collect-sdlc-speed.mjs";

// Shape of a `gh api repos/{owner}/{repo}/pulls?state=closed` item (repo-scoped, carries head.ref).
const pull = (over = {}) => ({
  number: 6678,
  user: { login: "mattbutlerengineering" },
  labels: [{ name: "tier:trivial" }],
  created_at: "2026-10-15T05:26:59Z",
  merged_at: "2026-10-15T05:37:59Z",
  head: { ref: "fix/issue-6678-thing" },
  ...over,
});

const pr = (number, authorClass, minutes) => ({ number, authorClass, openToMergeMin: minutes });

describe("classifyAuthor", () => {
  it("classifies dependabot in REST and gh formats", () => {
    expect(classifyAuthor({ author: "dependabot[bot]", labels: [] })).toBe("dependabot");
    expect(classifyAuthor({ author: "app/dependabot", labels: [] })).toBe("dependabot");
  });
  it("classifies github-actions automation", () => {
    expect(classifyAuthor({ author: "github-actions[bot]", labels: [] })).toBe("github-actions");
  });
  it("classifies agent-authored label, human otherwise", () => {
    expect(classifyAuthor({ author: "mattbutlerengineering", labels: ["agent-authored"] })).toBe(
      "agent"
    );
    expect(classifyAuthor({ author: "mattbutlerengineering", labels: ["tier:trivial"] })).toBe(
      "human"
    );
  });
  it("lets bot authors win over the agent label", () => {
    expect(classifyAuthor({ author: "dependabot[bot]", labels: ["agent-authored"] })).toBe(
      "dependabot"
    );
  });
});

describe("percentile", () => {
  it("uses nearest-rank on a fixed fixture", () => {
    const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 90)).toBe(90);
    expect(percentile([7], 90)).toBe(7);
  });
  it("returns 0 for empty input, not NaN", () => {
    expect(percentile([], 50)).toBe(0);
  });
});

describe("normalizers", () => {
  it("normalizes a pull to minutes open->merge", () => {
    expect(normalizePull(pull())).toMatchObject({
      number: 6678,
      authorClass: "human",
      openToMergeMin: 11,
    });
  });
  it("drops pulls that were never merged", () => {
    expect(normalizePull(pull({ merged_at: null }))).toBeNull();
  });
  it("classifies an unlabeled worktree-agent branch as agent", () => {
    expect(normalizePull(pull({ head: { ref: "worktree-agent-ab12cd" } }))).toMatchObject({
      authorClass: "agent",
    });
  });
  it("excludes bookkeeping PRs from the sample instead of counting them as human", () => {
    const labels = [{ name: "agent-authored" }];
    expect(
      normalizePull(pull({ labels, head: { ref: "chore/queue-telemetry-2026-10-15" } }))
    ).toBeNull();
    expect(normalizePull(pull({ labels, head: { ref: "automation/drift-fix" } }))).toBeNull();
    expect(normalizePull(pull({ labels, head: { ref: "metrics/learning-loop" } }))).toBeNull();
    expect(normalizePull(pull({ head: { ref: "metrics/learning-loop" } }))).toBeNull();
  });
  it("keeps dependabot and github-actions PRs in their own classes", () => {
    expect(
      normalizePull(pull({ user: { login: "dependabot[bot]" }, head: { ref: "dependabot/npm/x" } }))
    ).toMatchObject({ authorClass: "dependabot" });
    expect(
      normalizePull(pull({ user: { login: "github-actions[bot]" }, head: { ref: "foo" } }))
    ).toMatchObject({ authorClass: "github-actions" });
  });
});

describe("mergedWithin", () => {
  const now = new Date("2026-10-18T12:00:00Z");
  it("keeps pulls merged inside the window and drops older or unmerged ones", () => {
    const inside = pull({ merged_at: "2026-10-12T12:00:01Z" });
    const outside = pull({ merged_at: "2026-10-11T11:59:59Z" });
    const unmerged = pull({ merged_at: null });
    expect([inside, outside, unmerged].filter((p) => mergedWithin(p, 7, now))).toEqual([inside]);
  });
});

describe("ci runs", () => {
  it("drops cancelled/skipped/in-flight runs", () => {
    const base = { run_started_at: "2026-10-15T05:00:00Z", updated_at: "2026-10-15T05:10:00Z" };
    expect(normalizeCiRun({ ...base, conclusion: "cancelled" })).toBeNull();
    expect(normalizeCiRun({ ...base, conclusion: "skipped" })).toBeNull();
    expect(normalizeCiRun({ ...base, conclusion: null })).toBeNull();
    expect(normalizeCiRun({ ...base, conclusion: "success" })).toMatchObject({ wallMin: 10 });
  });
});

describe("summarizeSdlcSpeed", () => {
  const prs = [
    pr(1, "human", 10),
    pr(2, "human", 30),
    pr(3, "dependabot", 100),
    pr(4, "dependabot", 1440),
    pr(5, "dependabot", 600),
    pr(6, "dependabot", 5),
    pr(7, "agent", 20),
  ];
  const ciRuns = [
    { wallMin: 4, touchedLockfile: false, jobs: [{ name: "Test", durationMin: 3 }] },
    {
      wallMin: 8,
      touchedLockfile: false,
      jobs: [
        { name: "Test", durationMin: 6 },
        { name: "Lint", durationMin: 1 },
      ],
    },
    { wallMin: 23, touchedLockfile: true, jobs: [{ name: "Test", durationMin: 14 }] },
    { wallMin: 6, touchedLockfile: false, jobs: [] },
  ];
  const summary = summarizeSdlcSpeed({ prs, ciRuns, protection: { strict: false } });

  it("splits by class with p50/p90/max and the 3 slowest PRs", () => {
    expect(summary.prs.total).toBe(7);
    expect(summary.prs.byClass.dependabot).toMatchObject({ count: 4, max: 1440, p90: 1440 });
    expect(summary.prs.byClass.dependabot.slowest).toEqual([4, 5, 3]);
    expect(summary.prs.byClass.human).toMatchObject({ count: 2, p50: 10, p90: 30 });
  });
  it("includes empty classes as zeros", () => {
    expect(summary.prs.byClass["github-actions"]).toEqual({
      count: 0,
      p50: 0,
      p90: 0,
      max: 0,
      slowest: [],
    });
  });
  it("summarizes CI wall time, slowest job by median, lockfile share", () => {
    expect(summary.ci.runs).toBe(4);
    expect(summary.ci.p50).toBe(6);
    expect(summary.ci.slowestJob).toEqual({ name: "Test", medianMin: 6 });
    expect(summary.ci.lockfileShare).toBe(0.25);
  });
  it("excludes unsampled (null) runs from the lockfile share denominator", () => {
    const s = summarizeSdlcSpeed({
      prs: [],
      ciRuns: [
        { wallMin: 5, touchedLockfile: true, jobs: [] },
        { wallMin: 5, touchedLockfile: false, jobs: [] },
        { wallMin: 5, touchedLockfile: null, jobs: [] },
      ],
      protection: null,
    });
    expect(s.ci.lockfileShare).toBe(0.5);
  });
  it("records why mainStrict is null instead of fabricating a value", () => {
    expect(summary.mainStrictSource).toBe("protection");
    const unknown = summarizeSdlcSpeed({ prs: [], ciRuns: [], protection: null });
    expect(unknown.mainStrict).toBeNull();
    expect(unknown.mainStrictSource).toBe("unavailable");
  });
  it("breaks slowest-job ties deterministically by name", () => {
    const run = (name) => ({
      wallMin: 1,
      touchedLockfile: null,
      jobs: [{ name, durationMin: 2.8 }],
    });
    const a = summarizeSdlcSpeed({
      prs: [],
      ciRuns: [run("Test"), run("Dependency Sync")],
      protection: null,
    });
    const b = summarizeSdlcSpeed({
      prs: [],
      ciRuns: [run("Dependency Sync"), run("Test")],
      protection: null,
    });
    expect(a.ci.slowestJob).toEqual({ name: "Dependency Sync", medianMin: 2.8 });
    expect(b.ci.slowestJob).toEqual(a.ci.slowestJob);
  });
  it("reports mainStrict from protection, null when unknown", () => {
    expect(summary.mainStrict).toBe(false);
    expect(summarizeSdlcSpeed({ prs: [], ciRuns: [], protection: null }).mainStrict).toBeNull();
  });
  it("returns zeros for an empty window, never NaN", () => {
    const s = summarizeSdlcSpeed({ prs: [], ciRuns: [], protection: { strict: true } });
    expect(s.prs.total).toBe(0);
    expect(s.prs.byClass.human.p90).toBe(0);
    expect(s.ci).toEqual({ runs: 0, p50: 0, p90: 0, slowestJob: null, lockfileShare: 0 });
    expect(JSON.stringify(s)).not.toContain("NaN");
  });
});

describe("detectSdlcRegressions", () => {
  const mk = (depP90, ciP50) => ({
    prs: {
      byClass: {
        dependabot: { count: 12, p90: depP90, slowest: [9, 8, 7] },
        human: { count: 3, p90: 30, slowest: [] },
      },
    },
    ci: { runs: 10, p50: ciP50 },
  });
  it("proposes one issue when a class p90 rises >= 50%", () => {
    const out = detectSdlcRegressions(mk(1500, 10), mk(1000, 10));
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe(
      "sdlc-speed: dependabot PR p90 open-to-merge regressed week over week"
    );
  });
  it("proposes nothing under threshold", () => {
    expect(detectSdlcRegressions(mk(1400, 12), mk(1000, 10))).toEqual([]);
  });
  it("proposes for CI p50 up >= 30%", () => {
    const out = detectSdlcRegressions(mk(1000, 13), mk(1000, 10));
    expect(out.map((p) => p.title)).toEqual([
      "sdlc-speed: ci.yml p50 wall time regressed week over week",
    ]);
  });
  it("ignores a missing or zero baseline", () => {
    expect(detectSdlcRegressions(mk(1500, 10), null)).toEqual([]);
    expect(detectSdlcRegressions(mk(1500, 10), mk(0, 0))).toEqual([]);
  });

  it("proposes nothing for a class with too few PRs to support a p90", () => {
    // Measured 2026-11-30: the dependabot class held 4 merged PRs, so its p90
    // IS its max. One grouped bump of 42 production deps (#9455, 175 min) took
    // the p90 from 46.2 to 174.3 min (+277%) with no change in how work flowed.
    const small = (p90) => ({
      prs: { byClass: { dependabot: { count: 4, p90, slowest: [9455, 9450, 9451] } } },
      ci: { runs: 10, p50: 10 },
    });
    expect(detectSdlcRegressions(small(174.3), small(46.2))).toEqual([]);
  });

  it("proposes nothing when only the baseline week is under the sample floor", () => {
    const wk = (count, p90) => ({
      prs: { byClass: { dependabot: { count, p90, slowest: [] } } },
      ci: { runs: 10, p50: 10 },
    });
    expect(detectSdlcRegressions(wk(MIN_CLASS_P90_SAMPLE, 300), wk(4, 100))).toEqual([]);
  });
});

describe("upsertSensorRow", () => {
  const entry = (date, extra = {}) => ({ date, sensor: "sdlcSpeed", available: true, ...extra });
  it("two runs on different days append two comparable rows", () => {
    const one = upsertSensorRow("", entry("2026-10-08"));
    const two = upsertSensorRow(one, entry("2026-10-15"));
    expect(two.trim().split("\n")).toHaveLength(2);
  });
  it("replaces a same-day row and keeps other sensors and unparseable lines", () => {
    const base = 'not json\n{"date":"2026-10-15","sensor":"ciHealth"}\n';
    const once = upsertSensorRow(base, entry("2026-10-15", { v: 1 }));
    const out = upsertSensorRow(once, entry("2026-10-15", { v: 2 }));
    expect(out.trim().split("\n")).toHaveLength(3);
    expect(out).toContain('"v":2');
    expect(out).not.toContain('"v":1');
  });
});

describe("dedupeProposals", () => {
  const proposals = [
    { title: "a", body: "x" },
    { title: "b", body: "y" },
  ];
  it("drops proposals whose title matches an open issue", () => {
    expect(dedupeProposals(proposals, ["a"])).toEqual([{ title: "b", body: "y" }]);
  });
  it("files at most one per run", () => {
    expect(dedupeProposals(proposals, [])).toHaveLength(1);
  });
});

describe("selectBaseline (#8418: non-overlapping windows only)", () => {
  const row = (date, over = {}) => ({
    date,
    sensor: "sdlcSpeed",
    available: true,
    days: 7,
    ...over,
  });

  it("skips a row one day earlier whose 7-day window overlaps today's (11-05 vs 11-06)", () => {
    const rows = [row("2026-10-26"), row("2026-11-02"), row("2026-11-05")];
    expect(selectBaseline(rows, "2026-11-06", 7)?.date).toBe("2026-10-26");
  });

  it("returns the latest row at least `days` earlier", () => {
    const rows = [row("2026-10-26"), row("2026-11-02"), row("2026-11-05")];
    expect(selectBaseline(rows, "2026-11-09", 7)?.date).toBe("2026-11-02");
  });

  it("accepts a row exactly `days` earlier (adjacent, not overlapping)", () => {
    expect(selectBaseline([row("2026-10-30")], "2026-11-06", 7)?.date).toBe("2026-10-30");
  });

  it("is null when only overlapping rows exist", () => {
    expect(selectBaseline([row("2026-11-05")], "2026-11-06", 7)).toBeNull();
  });

  it("ignores unavailable, non-sdlcSpeed, and same-day rows", () => {
    const rows = [
      row("2026-10-20", { available: false }),
      row("2026-10-21", { sensor: "ciHealth" }),
      row("2026-11-06"),
    ];
    expect(selectBaseline(rows, "2026-11-06", 7)).toBeNull();
  });

  it("ignores the baseline row's own `days` (legacy rows without it work)", () => {
    const { days: _d, ...legacy } = row("2026-10-30");
    expect(selectBaseline([legacy], "2026-11-06", 7)?.date).toBe("2026-10-30");
  });

  it("only the prior row's end date matters, not its length", () => {
    // prior covered 14 days ending 11-02 (starts 10-19); current 7-day window starts 10-30.
    // Non-overlap only needs prior end <= current start, so a longer prior window is fine.
    expect(selectBaseline([row("2026-10-30", { days: 14 })], "2026-11-06", 7)?.date).toBe(
      "2026-10-30"
    );
  });
});

describe("latestSdlcSpeedDate", () => {
  const row = (date, over = {}) => ({ date, sensor: "sdlcSpeed", available: true, ...over });

  it("returns the most recent healthy row's date", () => {
    expect(latestSdlcSpeedDate([row("2026-11-02"), row("2026-11-09"), row("2026-10-26")])).toBe(
      "2026-11-09"
    );
  });

  it("ignores unavailable rows and other sensors", () => {
    expect(
      latestSdlcSpeedDate([
        row("2026-11-09", { available: false }),
        row("2026-11-10", { sensor: "ciHealth" }),
        row("2026-11-02"),
      ])
    ).toBe("2026-11-02");
  });

  it("is null when no row exists", () => {
    expect(latestSdlcSpeedDate([])).toBeNull();
  });
});

describe("isSdlcSpeedDue (#9236: self-heal a dropped Monday write)", () => {
  const row = (date, over = {}) => ({ date, sensor: "sdlcSpeed", available: true, ...over });

  it("is always due on Monday, regardless of recent rows", () => {
    // 2026-11-09 is a Monday.
    expect(isSdlcSpeedDue({ rows: [row("2026-11-06")], date: "2026-11-09", days: 7 })).toBe(true);
  });

  it("is not due on a non-Monday when the latest row is still fresh", () => {
    // 2026-11-10 is a Tuesday; latest row is only 1 day old.
    expect(isSdlcSpeedDue({ rows: [row("2026-11-09")], date: "2026-11-10", days: 7 })).toBe(false);
  });

  it("self-heals on a non-Monday once the latest merged row is a full window old", () => {
    // 2026-11-17 is a Tuesday. The automation PR's branch-vs-main race (#9236)
    // can silently drop Monday's write, so the next day must not wait a full
    // week for the following Monday once the gap reaches `days`.
    expect(isSdlcSpeedDue({ rows: [row("2026-11-09")], date: "2026-11-17", days: 7 })).toBe(true);
  });

  it("is due when no row has ever been recorded", () => {
    expect(isSdlcSpeedDue({ rows: [], date: "2026-11-10", days: 7 })).toBe(true);
  });
});

// Every string here was captured verbatim from a real `gh` invocation in a Claude Code
// Remote session (2026-12-02), not written from memory: a detector pinned to a plausible
// error shape ships dead (gotchas.md, #6312).
describe("isTransientGhFailure", () => {
  it("retries a 5xx, which is the failure that kills a whole fire's report (#10009)", () => {
    expect(isTransientGhFailure("gh: Bad Gateway (HTTP 502)\n")).toBe(true);
    expect(isTransientGhFailure("gh: Server Error (HTTP 500)\n")).toBe(true);
    expect(isTransientGhFailure("gh: Service Unavailable (HTTP 503)\n")).toBe(true);
  });

  it("retries a transport error, which carries no HTTP status at all", () => {
    // Verbatim from `GH_HOST=nonexistent.invalid gh api repos/a/b`. "Bad Gateway" appears
    // here as prose with no `(HTTP nnn)` token, so a detector keyed on the digits 502
    // would miss it and one keyed on the words would misread a 404 body.
    expect(
      isTransientGhFailure('Get "https://nonexistent.invalid/api/v3/repos/a/b": Bad Gateway\n')
    ).toBe(true);
    expect(isTransientGhFailure("")).toBe(true);
    expect(isTransientGhFailure(undefined)).toBe(true);
  });

  it("does NOT retry a 4xx, which is deterministic and would just cost three calls", () => {
    expect(isTransientGhFailure("gh: Not Found (HTTP 404)\n")).toBe(false);
    expect(isTransientGhFailure("gh: GitHub GraphQL is not available (HTTP 403)\n")).toBe(false);
    expect(isTransientGhFailure("gh: Validation Failed (HTTP 422)\n")).toBe(false);
    expect(isTransientGhFailure("gh: Bad credentials (HTTP 401)\n")).toBe(false);
  });

  it("reads the LAST status in the text, so a 404 response body cannot mask the real code", () => {
    // `gh` prints the response body before its own `(HTTP nnn)` line.
    expect(
      isTransientGhFailure('{"message":"Not Found","status":"404"}gh: Bad Gateway (HTTP 502)\n')
    ).toBe(true);
  });
});

describe("gh retry", () => {
  const transient = () => {
    const error = new Error("Command failed: gh api repos/o/r");
    error.stderr = "gh: Bad Gateway (HTTP 502)\n";
    return error;
  };

  it("returns the first success without sleeping", () => {
    const slept = [];
    const run = () => "ok";

    expect(gh(["api", "x"], { run, sleep: (ms) => slept.push(ms) })).toBe("ok");
    expect(slept).toEqual([]);
  });

  it("retries a transient failure and returns the eventual success", () => {
    const slept = [];
    let calls = 0;
    const run = () => {
      calls += 1;
      if (calls < 3) throw transient();
      return "ok";
    };

    expect(gh(["api", "x"], { run, sleep: (ms) => slept.push(ms), delays: [1, 2, 3] })).toBe("ok");
    expect(calls).toBe(3);
    expect(slept).toEqual([1, 2]);
  });

  it("rethrows the last error once the delays run out, rather than returning nothing", () => {
    let calls = 0;
    const run = () => {
      calls += 1;
      throw transient();
    };

    expect(() => gh(["api", "x"], { run, sleep: () => {}, delays: [1, 2] })).toThrow(
      /Command failed/
    );
    expect(calls).toBe(3);
  });

  it("rethrows a 4xx on the first attempt, making no further paid API calls", () => {
    let calls = 0;
    const run = () => {
      calls += 1;
      const error = new Error("Command failed: gh api repos/o/r");
      error.stderr = "gh: Not Found (HTTP 404)\n";
      throw error;
    };

    expect(() => gh(["api", "x"], { run, sleep: () => {}, delays: [1, 2] })).toThrow(/Command/);
    expect(calls).toBe(1);
  });

  it("reads the status out of error.message when stderr was not captured", () => {
    let calls = 0;
    const run = () => {
      calls += 1;
      throw new Error("Command failed: gh api repos/o/r\ngh: Not Found (HTTP 404)\n");
    };

    expect(() => gh(["api", "x"], { run, sleep: () => {}, delays: [1] })).toThrow(/Command/);
    expect(calls).toBe(1);
  });
});
