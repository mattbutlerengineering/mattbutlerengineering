import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorkflow, getJob, getStep } from "../lib/workflow.mjs";

/**
 * ci.yml's `test` job is sharded into duration-balanced matrix legs selected by
 * turbo `--filter`, joined by the `ci-gate` coverage steps (docs/features/ci-test-matrix-split).
 *
 * The invariant that matters: every workspace package that defines
 * `test:coverage` runs in exactly ONE leg, or in one complete shard set within
 * a leg. Zero means its tests silently stop gating; a partial shard set means
 * coverage is incomplete. Since #13849 the two balanced `@mbe/hospitality`
 * shards run SERIALLY in one `hospitality` leg (one runner slot per code PR),
 * while `rest` is derived by exclusion so a new package can never fall outside
 * every leg. This guard catches double-coverage, missing shards and drift (a
 * named package that no longer exists).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = loadWorkflow("ci.yml");
const testJob = getJob(workflow, "test");
const gateJob = getJob(workflow, "ci-gate") ?? {
  needs: [],
  if: null,
  env: {},
  steps: [],
};

const NAMED_LEGS = {
  hospitality: {
    pkg: "@mbe/hospitality",
    tasks: ["test:coverage:shard1", "test:coverage:shard2"],
  },
};

const NAMED_PACKAGES = [...new Set(Object.values(NAMED_LEGS).map((l) => l.pkg))].sort();

function legFilters() {
  const matrix = testJob.strategy?.matrix ?? {};
  const byLeg = Object.fromEntries((matrix.include ?? []).map((entry) => [entry.leg, entry]));
  return (matrix.leg ?? []).map((leg) => {
    const entry = byLeg[leg] ?? {};
    const tokens = String(entry.filter ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => t.replace(/^--filter=/, ""));
    return {
      leg,
      tasks: String(entry.task ?? "test:coverage")
        .split(/\s+/)
        .filter(Boolean),
      includes: tokens.filter((t) => !t.startsWith("!")),
      excludes: tokens.filter((t) => t.startsWith("!")).map((t) => t.slice(1)),
    };
  });
}

/** Workspace package name -> true for every package with a `test:coverage` script. */
function coveragePackages() {
  const dirs = [];
  for (const group of ["apps", "services", "packages", "tools", "plugins"]) {
    const base = resolve(ROOT, group);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base)) dirs.push(resolve(base, entry));
  }
  dirs.push(
    resolve(ROOT, "infrastructure/pulumi"),
    resolve(ROOT, "infrastructure/worker"),
    resolve(ROOT, "scripts")
  );
  return dirs
    .map((dir) => resolve(dir, "package.json"))
    .filter((p) => existsSync(p))
    .map((p) => JSON.parse(readFileSync(p, "utf8")))
    .filter((pkg) => pkg.scripts?.["test:coverage"])
    .map((pkg) => pkg.name);
}

/** Does `leg` select `pkg`? Includes narrow to the listed set; excludes only subtract. */
function selects(leg, pkg) {
  const included = leg.includes.length === 0 || leg.includes.includes(pkg);
  return included && !leg.excludes.includes(pkg);
}

describe("ci.yml test legs", () => {
  const legs = legFilters();

  it("declares the named legs plus an exclusion-derived rest leg", () => {
    expect(legs.map((l) => l.leg).sort()).toEqual([...Object.keys(NAMED_LEGS), "rest"].sort());
    for (const [leg, spec] of Object.entries(NAMED_LEGS)) {
      expect(legs.find((l) => l.leg === leg)).toMatchObject({
        includes: [spec.pkg],
        excludes: [],
        tasks: spec.tasks,
      });
    }
    const rest = legs.find((l) => l.leg === "rest");
    expect(rest.includes).toEqual([]);
    expect(rest.tasks).toEqual(["test:coverage"]);
    expect([...rest.excludes].sort()).toEqual(NAMED_PACKAGES);
  });

  // #10009: the rialto leg ran ~0.5 min of work but paid a full dispatch wait
  // (median 15.2 min, max 16.8 min across the 2026-11-28 runs) plus its own
  // workspace setup. It rides in `rest`, which stays well inside the
  // hospitality leg that sets the critical path.
  it("runs rialto inside the rest leg rather than a leg of its own", () => {
    expect(legs.map((l) => l.leg)).not.toContain("rialto");
    const rest = legs.find((l) => l.leg === "rest");
    expect(selects(rest, "@mattbutlerengineering/rialto")).toBe(true);
  });

  // #11158: same reasoning as the rialto fold, re-measured over the 363 PR
  // `ci.yml` runs of 2026-11-30..12-07. The reservations leg's own
  // `Run tests with coverage` step was 2s at p50 (a turbo cache hit on 317 of
  // 363 runs) while the job cost 36s at p50 — 33s of it checkout,
  // setup-workspace, cache restores and artifact uploads. That fixed overhead
  // summed to 207 runner-minutes across the window for 114 minutes of actual
  // test work. The work rides in `rest`; the overhead is not paid twice.
  it("runs reservations inside the rest leg rather than a leg of its own", () => {
    expect(legs.map((l) => l.leg)).not.toContain("reservations");
    const rest = legs.find((l) => l.leg === "rest");
    expect(selects(rest, "@mbe/reservations-service")).toBe(true);
  });

  it("every named package exists and defines test:coverage", () => {
    const known = coveragePackages();
    for (const pkg of NAMED_PACKAGES) expect(known).toContain(pkg);
  });

  it("selects every test:coverage package in exactly one leg or one complete shard set", () => {
    const packages = coveragePackages();
    expect(packages.length).toBeGreaterThan(10);
    for (const pkg of packages) {
      const hits = legs.filter((leg) => selects(leg, pkg));
      if (pkg === "@mbe/hospitality") {
        // #13849: both shards in ONE leg (one runner slot), still a complete
        // partition of the suite and both coverage-final.json files uploaded.
        expect(hits.map((l) => l.leg)).toEqual(["hospitality"]);
        expect(hits.flatMap((l) => l.tasks).sort()).toEqual([
          "test:coverage:shard1",
          "test:coverage:shard2",
        ]);
      } else {
        expect(
          hits,
          `${pkg} is selected by legs: [${hits.map((l) => l.leg).join(", ")}]`
        ).toHaveLength(1);
      }
    }
  });

  it("runs each leg's tasks serially with the --concurrency=2 cap and the leg filter", () => {
    const step = getStep(testJob, "Run tests with coverage");
    expect(step.env).toMatchObject({ TASKS: "${{ matrix.task }}", FILTER: "${{ matrix.filter }}" });
    // Fail-closed: a failing first shard must fail the job, never publish a
    // green CI Gate from half the coverage.
    expect(step.run).toContain("set -euo pipefail");
    expect(step.run).toContain('read -r -a TASK_LIST <<< "$TASKS"');
    expect(step.run).toContain('for TASK in "${TASK_LIST[@]}"; do');
    expect(step.run).toContain('pnpm turbo run "$TASK" --concurrency=2 "${FILTER_PARTS[@]}"');
  });

  it("uploads per-leg coverage and test-results artifacts at fixed depths", () => {
    const coverage = getStep(testJob, "Upload coverage artifact") ?? {
      with: { name: "", path: "" },
    };
    expect(coverage.with.name).toBe("coverage-${{ matrix.leg }}");
    expect(coverage.with.path.split("\n").filter(Boolean)).toEqual([
      "*/coverage/coverage-final.json",
      "*/*/coverage/coverage-final.json",
      "*/*/coverage/shard-*/coverage-final.json",
    ]);
    expect(coverage.with.path).not.toContain("**");
    const results = getStep(testJob, "Upload test results");
    expect(results.with.name).toBe("test-results-node${{ matrix.node-version }}-${{ matrix.leg }}");
  });

  it("moves coverage enforcement out of the legs", () => {
    expect(testJob.env.COVERAGE_THRESHOLD).toBeUndefined();
    const names = testJob.steps.map((s) => s.name);
    expect(names).not.toContain("Enforce repo-wide coverage threshold");
    expect(names).not.toContain("Enforce agent-core coverage threshold");
    expect(names).not.toContain("Upload coverage reports");
  });
});

describe("ci.yml CI Gate coverage steps (#10010)", () => {
  it("only runs the coverage steps when every test leg passed", () => {
    expect(gateJob.needs).toContain("test");
    for (const name of [
      "Download coverage artifacts",
      "Merge sharded hospitality coverage and enforce package thresholds",
      "Enforce repo-wide coverage threshold",
      "Enforce agent-core coverage threshold",
    ]) {
      expect((getStep(gateJob, name) ?? {}).if).toBe("needs.test.result == 'success'");
    }
  });

  it("merges sharded hospitality coverage and enforces apps/hospitality/.coverage-thresholds.json", () => {
    const merge = getStep(
      gateJob,
      "Merge sharded hospitality coverage and enforce package thresholds"
    );
    expect(merge?.run ?? "").toContain("scripts/merge-istanbul-coverage.mjs");
    expect(merge?.run ?? "").toContain("--out apps/hospitality/coverage/coverage-final.json");
    expect(merge?.run ?? "").toContain("--thresholds apps/hospitality/.coverage-thresholds.json");
    expect(merge?.run ?? "").toContain("--remove-inputs");
  });

  it("downloads every leg's coverage into the workspace root", () => {
    const download = getStep(gateJob, "Download coverage artifacts") ?? { with: {} };
    expect(download.with).toMatchObject({
      pattern: "coverage-*",
      "merge-multiple": true,
      path: ".",
    });
  });

  it("enforces the 60% repo-wide and 80% agent-core thresholds", () => {
    expect(String(gateJob.env.COVERAGE_THRESHOLD)).toBe("60");
    const agent = getStep(gateJob, "Enforce agent-core coverage threshold") ?? {};
    expect(agent.run ?? "").toMatch(/-lt 80\b/);
    const repo = getStep(gateJob, "Enforce repo-wide coverage threshold") ?? {};
    expect(repo.run ?? "").toContain("TOTAL_LINES");
    expect(repo.run ?? "").toMatch(/-eq 0/);
  });

  it("uploads to codecov", () => {
    expect((getStep(gateJob, "Upload coverage reports") ?? {}).uses).toMatch(
      /^codecov\/codecov-action@/
    );
  });
});

describe("ci.yml CI Gate wiring", () => {
  const gate = getJob(workflow, "ci-gate");

  it("needs the legs; the coverage gate runs inside CI Gate", () => {
    expect(gate.needs).toContain("test");
    expect(gate.needs).not.toContain("test-coverage-gate");
  });

  it("keeps report-health keyed on the surviving `test` job id", () => {
    expect(getJob(workflow, "report-health").needs).toContain("test");
  });
});
