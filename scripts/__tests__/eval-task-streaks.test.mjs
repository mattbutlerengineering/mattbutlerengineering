import { describe, it, expect } from "vitest";
import {
  STREAK_THRESHOLD,
  DEFAULT_STALE_TOLERANCE_DAYS,
  parseEvalHistory,
  classifyEvalHistory as classifyEvalHistoryAt,
  classifyTaskStreaks as classifyTaskStreaksAt,
  streakDedupeKey,
} from "../eval-task-streaks.mjs";

// The recency axis measures the newest row against the wall clock, so the fixed
// November fixtures below are classified against a fixed clock one day after the
// newest of them. Tests that exercise recency itself pass `nowMs` explicitly.
const NOW_MS = Date.parse("2026-11-05T06:00:00.000Z");
const classifyTaskStreaks = (entries, options) =>
  classifyTaskStreaksAt(entries, { nowMs: NOW_MS, ...options });
const classifyEvalHistory = (text, options) =>
  classifyEvalHistoryAt(text, { nowMs: NOW_MS, ...options });

// One persisted eval report row, oldest = day 1. `outcomes` maps taskId -> passed.
const row = (day, outcomes) => ({
  timestamp: `2026-11-${String(day).padStart(2, "0")}T06:00:00.000Z`,
  runId: `eval-${day * 7}`,
  tasks: Object.entries(outcomes).map(([taskId, passed]) => ({ taskId, passed })),
});

const FLAT = { good: true };

describe("classifyTaskStreaks", () => {
  it("names the threshold as a constant of 3", () => {
    expect(STREAK_THRESHOLD).toBe(3);
  });

  it("reports a task failing N consecutive runs even when the suite score is flat", () => {
    const history = [1, 2, 3, 4].map((d) => row(d, { ...FLAT, "dep-bump": false }));
    const verdict = classifyTaskStreaks(history);
    expect(verdict.status).toBe("alarm");
    expect(verdict.alarms).toEqual([
      expect.objectContaining({
        taskId: "dep-bump",
        streak: 4,
        dedupeKey: streakDedupeKey("dep-bump"),
      }),
    ]);
  });

  it("does not report a task failing fewer than N consecutive runs", () => {
    const history = [
      row(1, { ...FLAT, t: true }),
      row(2, { ...FLAT, t: false }),
      row(3, { ...FLAT, t: false }),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("resets the streak on a pass (fail, pass, fail)", () => {
    const history = [
      row(1, { t: false }),
      row(2, { t: false }),
      row(3, { t: true }),
      row(4, { t: false }),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("does not alarm on a newly added task with a short history", () => {
    const history = [row(1, FLAT), row(2, FLAT), row(3, { ...FLAT, fresh: false })];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("does not judge a run marked as an infrastructure failure (#14137)", () => {
    const history = [1, 2, 3, 4].map((d) => ({
      ...row(d, FLAT),
      tasks: [
        { taskId: "good", passed: true },
        {
          taskId: "dep-bump",
          passed: false,
          turns: 5,
          costUsd: 0.2,
          infrastructureFailure: "command denied",
        },
      ],
    }));
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("fails closed on an empty history", () => {
    expect(classifyTaskStreaks([])).toMatchObject({ status: "undeterminable" });
  });

  it("fails closed when no row carries a task array", () => {
    expect(classifyTaskStreaks([{ timestamp: "2026-11-01T00:00:00Z" }])).toMatchObject({
      status: "undeterminable",
    });
  });

  it("orders by timestamp, not file order", () => {
    const history = [
      row(3, { t: false }),
      row(1, { t: false }),
      row(4, { t: true }),
      row(2, { t: false }),
    ];
    // chronologically F F F P -> latest run passed, no streak
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });
});

// A raw task entry; `extra` carries turns/costUsd/judgeResult.
const task = (taskId, passed, extra = {}) => ({ taskId, passed, ...extra });
const at = (day, tasks, timestamp = `2026-11-${String(day).padStart(2, "0")}T06:00:00.000Z`) => ({
  ...(timestamp === null ? {} : { timestamp }),
  tasks,
});
const NON_RUN = { turns: 0, costUsd: 0 };
const JUDGE_THREW = {
  turns: 11,
  costUsd: 0.7,
  judgeResult: { passed: false, confidence: 0, evaluationFailed: true },
};
const JUDGED = { turns: 9, costUsd: 0.4, judgeResult: { passed: false, confidence: 0.2 } };

describe("classifyTaskStreaks: unjudged rows are skipped, never counted or resetting (#10139 review)", () => {
  it("does not count non-runs (0 turns, $0) as judged failures", () => {
    const history = [
      at(1, [task("a", false, JUDGED), task("b", true, JUDGED)]),
      at(2, [task("a", false, NON_RUN), task("b", true, JUDGED)]),
      at(3, [task("a", false, NON_RUN), task("b", true, JUDGED)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("does not count rows where the judge threw as judged failures", () => {
    const history = [
      at(1, [task("a", false, JUDGED), task("b", true, JUDGED)]),
      at(2, [task("a", false, JUDGE_THREW), task("b", true, JUDGED)]),
      at(3, [task("a", false, JUDGE_THREW), task("b", true, JUDGED)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });

  it("is undeterminable, with a reason, when every newest-row task is unjudged (#10390)", () => {
    const history = [
      at(1, [task("a", false, JUDGED), task("b", true, JUDGED)]),
      at(2, [task("a", false, NON_RUN), task("b", false, JUDGE_THREW)]),
    ];
    const verdict = classifyTaskStreaks(history);
    expect(verdict.status).toBe("undeterminable");
    expect(verdict.reason).not.toBe("");
    expect(verdict.unjudged).toEqual(["a", "b"]);
    expect(verdict.alarms).toEqual([]);
  });

  it("lists newest-row unjudged task ids on an ok verdict (#10390)", () => {
    const history = [
      at(1, [task("a", true, JUDGED), task("b", true, JUDGED)]),
      at(2, [task("a", true, JUDGED), task("b", false, NON_RUN)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", unjudged: ["b"] });
  });

  it("lists unjudged task ids on an alarm verdict and an empty list when all judged (#10390)", () => {
    const failing = [
      at(1, [task("a", false, JUDGED), task("b", true, JUDGED)]),
      at(2, [task("a", false, JUDGED), task("b", true, JUDGED)]),
      at(3, [task("a", false, JUDGED), task("b", false, NON_RUN)]),
    ];
    expect(classifyTaskStreaks(failing)).toMatchObject({ status: "alarm", unjudged: ["b"] });
    const healthy = [at(1, [task("a", true, JUDGED)])];
    expect(classifyTaskStreaks(healthy)).toMatchObject({ status: "ok", unjudged: [] });
  });

  it("a non-run between judged failures neither counts nor resets", () => {
    const history = [
      at(1, [task("a", false, JUDGED)]),
      at(2, [task("a", false, JUDGED)]),
      at(3, [task("a", false, NON_RUN)]),
      at(4, [task("a", false, JUDGED)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({
      status: "alarm",
      alarms: [expect.objectContaining({ taskId: "a", streak: 3 })],
    });
  });

  it("treats passed:null like a task missing from the row: skipped, no reset", () => {
    const history = [
      at(1, [task("a", false)]),
      at(2, [task("a", false)]),
      at(3, [task("a", null)]),
      at(4, [task("a", false)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "alarm" });
  });

  it("treats a row with an empty tasks array the same way (no reset)", () => {
    const history = [
      at(1, [task("a", false)]),
      at(2, [task("a", false)]),
      at(3, []),
      at(4, [task("a", false)]),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "alarm" });
  });
});

describe("classifyTaskStreaks: rows without a timestamp (#10139 review)", () => {
  it("keeps an undated row at its file position instead of sorting it oldest", () => {
    const history = [
      at(1, [task("a", false)]),
      at(2, [task("a", false)]),
      at(3, [task("a", false)]),
      at(0, [task("a", true)], null),
    ];
    expect(classifyTaskStreaks(history)).toMatchObject({ status: "ok", alarms: [] });
  });
});

describe("classifyTaskStreaks: recency axis over the recorded history", () => {
  // Three failing runs is a streak by every other rule here, so these cases
  // isolate the age of the newest row as the only thing that changes.
  const streaking = [1, 2, 3].map((d) => row(d, { "dep-bump": false }));
  const newest = Date.parse("2026-11-03T06:00:00.000Z");
  const days = (n) => n * 24 * 60 * 60 * 1000;

  it("tolerates two weekly checkpoint slots", () => {
    expect(DEFAULT_STALE_TOLERANCE_DAYS).toBe(14);
  });

  it("still alarms while the newest row is within the tolerance", () => {
    const verdict = classifyTaskStreaks(streaking, { nowMs: newest + days(13) });
    expect(verdict).toMatchObject({ status: "alarm" });
    expect(verdict.alarms).toHaveLength(1);
  });

  it("is undeterminable once the newest row is older than the tolerance", () => {
    const verdict = classifyTaskStreaks(streaking, { nowMs: newest + days(20) });
    expect(verdict).toMatchObject({ status: "undeterminable", alarms: [] });
    expect(verdict.reason).toContain("20.0 days old");
    expect(verdict.reason).toContain("14");
  });

  it("does not read a frozen history as a task that is failing now", () => {
    // The suite stopped recording on 2026-11-28 while #11776 blocked it, so by
    // 2026-12-18 the weekly fire re-alarmed on rows 20 days old whose cause was
    // already fixed and merged. A dead input is not a task verdict.
    const frozen = classifyTaskStreaks(streaking, {
      nowMs: Date.parse("2026-12-18T15:06:00.000Z"),
    });
    expect(frozen.status).toBe("undeterminable");
  });

  it("fails closed when no row carries a parseable timestamp", () => {
    const undated = [1, 2, 3].map((d) => at(d, [task("a", false)], null));
    expect(classifyTaskStreaks(undated)).toMatchObject({
      status: "undeterminable",
      alarms: [],
    });
  });
});

describe("classifyEvalHistory: truncated newest row fails closed (#10139 review)", () => {
  const lines = [1, 2, 3].map((d) => JSON.stringify(row(d, { t: false })));

  it("is undeterminable when the newest line is cut mid-write", () => {
    const text = `${lines.join("\n")}\n{"runId":"eval-9","tasks":[{"taskId":"t","pa`;
    expect(classifyEvalHistory(text)).toMatchObject({ status: "undeterminable", malformed: 1 });
  });

  it("still skips and counts a malformed line that is not the newest", () => {
    const text = `${lines[0]}\n{not json\n${lines[1]}\n${lines[2]}\n`;
    expect(classifyEvalHistory(text)).toMatchObject({ status: "alarm", malformed: 1 });
  });
});

describe("streakDedupeKey", () => {
  it("is keyed on the task id alone, stable across runs", () => {
    expect(streakDedupeKey("dep-bump")).toBe(streakDedupeKey("dep-bump"));
    expect(streakDedupeKey("dep-bump")).toContain("dep-bump");
    expect(streakDedupeKey("a")).not.toBe(streakDedupeKey("b"));
  });
});

describe("parseEvalHistory", () => {
  it("parses JSONL and skips blank lines", () => {
    const text = `${JSON.stringify(row(1, FLAT))}\n\n${JSON.stringify(row(2, FLAT))}\n`;
    expect(parseEvalHistory(text).entries).toHaveLength(2);
  });

  it("counts unparseable lines instead of dropping them silently", () => {
    const text = `${JSON.stringify(row(1, FLAT))}\n{not json\n`;
    expect(parseEvalHistory(text)).toMatchObject({ malformed: 1 });
  });

  it("returns no entries for an empty file", () => {
    expect(parseEvalHistory("")).toEqual({ entries: [], malformed: 0, newestMalformed: false });
  });
});
