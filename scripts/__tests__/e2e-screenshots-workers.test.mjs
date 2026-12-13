// #10009: `apps/hospitality/playwright.config.ts` is shared by two workflows.
// `e2e-screenshots.yml` runs the whole suite with NO backend on ONE runner —
// 871 tests using 1 worker for 47.8 minutes (run 47785241486), measured at
// 569 runner-min/day over 80 executions in the 7 days to 2026-12-07, the
// repo's largest single-job line. Its runner minutes are its wall minutes, so
// the worker count is a direct lever there.
//
// `e2e.yml` runs the same config against a REAL backend, three shards each
// with its own postgres. Two workers THERE would put two specs in one
// database. These cases pin the asymmetry: only the no-backend workflow may
// raise the count, and the env name must be the one the config reads.
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const ENV_KEY = "HOSPITALITY_E2E_WORKERS";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const screenshots = load(read("../../.github/workflows/e2e-screenshots.yml"));
const e2e = load(read("../../.github/workflows/e2e.yml"));
const config = read("../../apps/hospitality/playwright.config.ts");

/** Every `env:` map in a workflow: workflow level, job level and step level. */
function envMaps(workflow) {
  const maps = [workflow.env ?? {}];
  for (const job of Object.values(workflow.jobs ?? {})) {
    maps.push(job.env ?? {});
    for (const step of job.steps ?? []) maps.push(step.env ?? {});
  }
  return maps;
}

const valuesFor = (workflow) =>
  envMaps(workflow)
    .filter((m) => ENV_KEY in m)
    .map((m) => String(m[ENV_KEY]));

describe("hospitality E2E worker count by workflow (#10009)", () => {
  it("raises the count in the no-backend screenshots job", () => {
    const values = valuesFor(screenshots);
    expect(values).toHaveLength(1);
    const workers = Number(values[0]);
    expect(Number.isInteger(workers)).toBe(true);
    // Above 1 or the lever does nothing; at most 4 because `ubuntu-latest` is
    // 4 vCPU for a public repo and the dev server shares the container.
    expect(workers).toBeGreaterThan(1);
    expect(workers).toBeLessThanOrEqual(4);
  });

  it("leaves e2e.yml's real-backend shards at one worker", () => {
    // Not "sets it to 1" — it must set nothing, so the config's default is
    // what those shards get and there is one place to change.
    expect(valuesFor(e2e)).toEqual([]);
  });

  it("names the variable the config actually reads", () => {
    // A rename on one side only would silently drop the whole saving: the job
    // would keep one worker and no test would notice.
    expect(config).toContain(`process.env.${ENV_KEY}`);
  });

  it("never passes --workers on an e2e.yml hospitality run command", () => {
    // A CLI `--workers` overrides the config's worker count, so it would put
    // two specs in one real-backend database whatever the config resolves (#11268).
    const runs = Object.values(e2e.jobs ?? {}).flatMap((job) =>
      (job.steps ?? []).map((step) => String(step.run ?? ""))
    );
    const hospitality = runs.filter(
      (r) => r.includes("apps/hospitality") || r.includes("test:e2e")
    );
    expect(hospitality.length).toBeGreaterThan(0);
    for (const cmd of hospitality) expect(cmd).not.toMatch(/--workers\b/);
  });
});

// Raising the worker count only pays off on files Playwright can SPLIT. With
// `fullyParallel: false` in playwright.config.ts, parallelism is at FILE
// level, so one long spec pins one worker for its whole duration while the
// other drains the queue, and the job cannot finish before it does. Run
// 49060569561 (2 workers, 916 passed in 32.9m) ended with Playwright's own
// advice in the log: `Slow test file: [chromium] > e2e/timeline-phone-dialogs
// .spec.ts (8.3m) / Consider running tests from slow files in parallel`. At
// one worker the suite took 47.8m, so two perfectly balanced workers would be
// ~25m; the 8m gap to 32.9m is that tail.
//
// `test.describe.configure({ mode: "parallel" })` at MODULE scope is what
// lets the file's tests spread across workers. It is safe for these two and
// only because of the screenshots variant's isolation, which the cases above
// describe: no backend, `page.route`-mocked, test-scoped `mockedPage`
// (e2e/fixtures.ts), no module-level mutable state and no screenshot written
// by either file. Under e2e.yml's real backend the declaration is inert,
// because one worker cannot run two tests at once.
//
// The guard is on the declaration, not the duration: nothing here can time a
// suite, and a silent revert would hand the minutes straight back.
const PARALLEL_SPECS = [
  // 8.3m of a 32.9m run; 111 collected tests from 59 `test()` calls across 36
  // describes, because its parameterised `for` loops expand (#10009).
  "timeline-phone-dialogs.spec.ts",
  // 9.7m at one worker, where the declaration it already carries was inert.
  "locale-sweep.spec.ts",
];

describe("slow hospitality specs split across workers (#10009)", () => {
  for (const spec of PARALLEL_SPECS) {
    const source = read(`../../apps/hospitality/e2e/${spec}`);

    it(`${spec} declares parallel mode at module scope`, () => {
      // Anchored at column 0, so an indented copy inside one `test.describe`
      // (which would leave the rest of the file serial) and a commented-out
      // line both fail. Asserted before the first suite, because
      // `configure` applies to the scope it is called in.
      const lines = source.split("\n");
      const declared = lines.findIndex(
        (l) => l === 'test.describe.configure({ mode: "parallel" });'
      );
      expect(declared).toBeGreaterThan(-1);
      const firstSuite = lines.findIndex((l) => l.startsWith("test.describe("));
      if (firstSuite > -1) expect(declared).toBeLessThan(firstSuite);
    });

    it(`${spec} pins no suite back to serial`, () => {
      // `mode: "serial"` anywhere in the file would re-serialise that suite
      // and quietly restore the tail.
      expect(source).not.toContain('mode: "serial"');
    });
  }
});
