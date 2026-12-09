import { describe, it, expect } from "vitest";
import { billedMinutes, summarizeBilled } from "../dev-speed-report.mjs";

const at = (min) => new Date(Date.UTC(2026, 11, 9, 12, 0, 0) + min * 60_000).toISOString();

// Shape of one `actions/runs/<id>/jobs` entry. `startedMin`/`completedMin` are
// minutes from a fixed origin, so a 10-second job is `(0, 1 / 6)`.
const job = (name, startedMin, completedMin, conclusion = "success") => ({
  name,
  conclusion,
  created_at: at(0),
  started_at: at(startedMin),
  completed_at: at(completedMin),
});

describe("billedMinutes", () => {
  // GitHub bills each JOB separately, rounding its run time UP to the whole
  // minute, so a job that does nothing still costs a minute. This is the unit
  // the standing goal (#11122, Actions Linux minutes per day) is denominated
  // in, and it is NOT the wall-second sum every other statistic here reports.
  it("rounds each job up to a whole minute, with a one-minute floor", () => {
    expect(billedMinutes(0)).toBe(1);
    expect(billedMinutes(1)).toBe(1);
    expect(billedMinutes(59)).toBe(1);
    expect(billedMinutes(60)).toBe(1);
    expect(billedMinutes(61)).toBe(2);
    expect(billedMinutes(120)).toBe(2);
    expect(billedMinutes(599)).toBe(10);
  });

  it("bills nothing for a duration it cannot read", () => {
    expect(billedMinutes(Number.NaN)).toBe(0);
    expect(billedMinutes(-5)).toBe(0);
    expect(billedMinutes(undefined)).toBe(0);
  });
});

describe("summarizeBilled", () => {
  // Three jobs of 10 seconds each: 0.5 wall minutes, but 3 billed minutes.
  // Reading the wall sum understates this run's cost 6x, which is how a
  // high-frequency workflow of trivial jobs stays invisible to a wall-second
  // ranking (#11122).
  const trivial = {
    run: { id: 1, created_at: at(0) },
    jobs: [job("a", 0, 1 / 6), job("b", 0, 1 / 6), job("c", 0, 1 / 6)],
  };

  it("sums billed minutes per job, not per run", () => {
    const out = summarizeBilled([trivial]);
    expect(out.minPerRun).toBe(3);
    expect(out.wallMinPerRun).toBe(0.5);
    expect(out.runs).toBe(1);
  });

  it("reports the share of the bill that is pure per-job rounding", () => {
    const out = summarizeBilled([trivial]);
    // 1 - 0.5/3
    expect(out.roundingTaxShare).toBe(0.83);
  });

  // A cancelled job ran on a runner, so it is billed; a skipped job never
  // started one, so it is not. `jobTimes` keeps only success|failure, so the
  // existing statistics drop cancelled jobs — the bill must not.
  it("bills cancelled jobs and ignores skipped ones", () => {
    const out = summarizeBilled([
      {
        run: { id: 2, created_at: at(0) },
        jobs: [
          job("ran", 0, 1),
          job("gave up", 0, 1 / 6, "cancelled"),
          job("never started", 0, 0, "skipped"),
        ],
      },
    ]);
    expect(out.minPerRun).toBe(2);
    expect(out.byJob.map((j) => j.name)).not.toContain("never started");
  });

  it("scales to minutes per day at a given run rate", () => {
    const out = summarizeBilled([trivial], { runsPerDay: 100 });
    expect(out.minPerDay).toBe(300);
  });

  it("ranks jobs by the minutes they actually bill", () => {
    const out = summarizeBilled([
      {
        run: { id: 3, created_at: at(0) },
        jobs: [job("cheap", 0, 1 / 6), job("dear", 0, 5)],
      },
    ]);
    expect(out.byJob.map((j) => j.name)).toEqual(["dear", "cheap"]);
    expect(out.byJob[0].billedMinPerRun).toBe(5);
    expect(out.byJob[1].billedMinPerRun).toBe(1);
  });

  it("returns a zeroed summary for an empty sample", () => {
    const out = summarizeBilled([]);
    expect(out).toEqual({
      runs: 0,
      minPerRun: 0,
      wallMinPerRun: 0,
      roundingTaxShare: 0,
      minPerDay: 0,
      byJob: [],
    });
  });
});
