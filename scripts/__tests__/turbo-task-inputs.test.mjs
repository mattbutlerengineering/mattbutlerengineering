import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";
import { discoverPrismaServices } from "../discover-prisma-services.mjs";

/**
 * `@mbe/scripts`'s `test` / `test:coverage` turbo hashes must respond to the
 * files the suite actually reads — including files OUTSIDE `scripts/`.
 *
 * The defect this pins: root `turbo.json` declared no `inputs` for
 * `test:coverage`, so turbo hashed only the package's own files, and the task
 * hash was byte-identical before and after a mutation of
 * `apps/rialto-web/playwright.config.ts` — the file both visual-tolerance
 * guards (`visual-tolerance-guard.test.mjs`, `visual-defect-reproduction.test.mjs`)
 * exist to watch. Their soundness in CI was incidental: `ci.yml`'s `test` job
 * `needs: typecheck`, so typecheck saves the `github.sha`-keyed cache entry
 * first and `test` never gets to save a poisoned one (measured 0/29
 * `test:coverage` cache hits on `main`). Setting `TURBO_TOKEN` or dropping
 * that `needs:` would silently reopen the hole. `test` was worse still: root
 * inputs (`src/**`, `vitest.config.ts`) match nothing in `scripts/`, so its
 * hash ignored even the package's own sources.
 *
 * Second defect class (this PR's own first red CI run on #4644): explicit
 * turbo input globs do NOT respect .gitignore -- `$TURBO_DEFAULT$` does, extra
 * globs don't. Broad `apps/**`-style inputs hashed `.turbo/turbo-*.log` files
 * that turbo itself streams into sibling packages during a concurrent
 * unfiltered run (plus `node_modules/` and Prisma's `src/generated/**`), so
 * the hash moved mid-run under CI's `turbo test:coverage` while staying
 * deterministic under a local `--filter=@mbe/scripts` run. #4644 merged with
 * negations for node_modules/dist/coverage/test-results/playwright-report/
 * .turbo; the invariant test below pins the full property -- the resolved
 * input set may only contain paths nothing writes into at runtime -- so the
 * next glob edit fails deterministically here instead of flaking in CI.
 *
 * These tests probe the REAL hashing pipeline (`turbo --dry-run=json`), not
 * turbo.json's text: mutate a watched file (atomic rename, byte-checked
 * restore in `finally`), re-hash, assert the hash moved. `scripts/turbo.json`
 * (a turbo Package Configuration) is what makes them pass.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TURBO_BIN = join(ROOT, "node_modules", ".bin", "turbo");
const PLAYWRIGHT_CONFIG = join(ROOT, "apps/rialto-web/playwright.config.ts");
const OWN_SOURCE = join(ROOT, "scripts/visual-tolerance.mjs");
const OWN_README = join(ROOT, "scripts/README.md");
// typecheck-covers-tests.test.mjs reads every package's tsconfig*.json.
const PACKAGE_TSCONFIG = join(ROOT, "packages/cancellation-policy/tsconfig.test.json");

/**
 * Paths that build/test tooling writes into while a concurrent `turbo run` is
 * executing (all gitignored, all hashed anyway when an explicit glob matches
 * them): turbo's own per-task logs, package installs, coverage/junit output,
 * build dist, Storybook builds, Prisma client generation, Playwright
 * artifacts.
 */
const RUNTIME_WRITTEN_PATH =
  /(^|\/)(\.turbo|node_modules|coverage|test-results|dist|playwright-report|storybook-static)\/|src\/generated\//;

/**
 * Every task in the workspace, with its resolved input paths.
 *
 * `testTaskInputPaths()` below reads ONE task (`@mbe/scripts#test`), which is
 * how `@mbe/scripts#lint` kept 1,621 runtime-written inputs for as long as
 * this guard has existed: `scripts/turbo.json` gave `test` and `test:coverage`
 * the negation set in #4644 and left `lint`'s recursive JS glob bare,
 * so it resolved every workspace dependency's built JS under
 * `scripts/node_modules` into the lint hash. A per-task guard cannot report a
 * sibling task it never looks at (the #10679 lesson), so this one is derived
 * from the dry-run itself and covers whatever tasks exist.
 */
function allTaskInputPaths() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "build", "lint", "typecheck", "test", "test:coverage", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return tasks.map((t) => ({ taskId: t.taskId, inputs: Object.keys(t.inputs ?? {}) }));
}

/** One dry-run returns both task hashes; nothing executes and nothing caches. */
function taskHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache, even if CI has one configured.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/scripts", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/scripts#test"),
    coverage: hashOf("@mbe/scripts#test:coverage"),
  };
}

/** Resolved input file list of `@mbe/scripts#test` from one extra dry-run. */
function testTaskInputPaths() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "--filter=@mbe/scripts", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const task = tasks.find((t) => t.taskId === "@mbe/scripts#test");
  if (!task) throw new Error("dry-run has no task @mbe/scripts#test");
  return Object.keys(task.inputs);
}

/**
 * Replace `target`'s contents via write-to-temp + rename so concurrent test
 * workers reading the same file (visual-tolerance*.test.mjs read the live
 * playwright config at module load) never observe a partial write.
 */
function atomicWrite(target, contents) {
  const tmp = join(dirname(target), `.turbo-input-probe-${process.pid}`);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/**
 * Append a semantically inert comment to `target`, run `fn`, restore byte-identically.
 *
 * Under the probe lock, because `app-lint-covers-e2e.test.mjs` runs in a
 * parallel worker and appends to `apps/<app>/e2e/<n>.spec.ts`, which
 * `scripts/turbo.json` hashes through `$TURBO_ROOT$/apps/**`: an overlap makes
 * the restore check below compare against a tree this probe never touched.
 * See `scripts/lib/turbo-probe-lock.mjs` for the measured hash moves.
 */
function withAppendedProbe(target, fn) {
  return withTurboProbeLock(() => appendProbe(target, fn));
}

function appendProbe(target, fn) {
  const original = readFileSync(target);
  let result;
  let fnError;
  try {
    atomicWrite(
      target,
      Buffer.concat([
        original,
        Buffer.from(`\n// turbo-input-hash-probe ${process.pid}-${Date.now()}\n`),
      ])
    );
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    atomicWrite(target, original);
  }
  if (!readFileSync(target).equals(original)) {
    // Restore failure outranks any assertion error from `fn`: a dirty working
    // tree poisons every later hash comparison and git state. The outranked
    // error rides along as `cause` instead of being swallowed (the previous
    // throw-in-finally form masked it entirely — no-unsafe-finally).
    throw new Error(`failed to restore ${target} byte-identically`, { cause: fnError });
  }
  if (fnError) throw fnError;
  return result;
}

/**
 * Read the baseline and the probed hash back to back under ONE lock. A
 * baseline taken at describe time and compared with a later hash races any
 * worker that edits a hashed input in between (#12229, release PR #12196).
 */
function probeAgainstBaseline(target, fn) {
  return withTurboProbeLock(() => ({
    baseline: fn(),
    mutated: appendProbe(target, fn),
  }));
}

/**
 * Same, plus the A/B/A read taken after the byte-checked restore — still one
 * lock, and the same three dry-runs the callers below already paid for.
 *
 * The build probes that use it need the restore read for a reason the hash
 * probes above do not: `turbo-lockfile-global-dependency.test.mjs` mutates
 * `pnpm-lock.yaml` from a parallel worker, and its resolved dependencies are a
 * GLOBAL hash input, so that window moves a `#build` hash too. Reading the
 * restore under the SAME lock as the baseline is what makes "the hash came
 * back" evidence about this probe rather than about whatever else ran.
 */
function probeWithRestore(target, fn) {
  return withTurboProbeLock(() => ({
    baseline: fn(),
    mutated: appendProbe(target, fn),
    restored: fn(),
  }));
}

/**
 * Append an inert comment to EVERY `target`, run `fn`, restore all of them
 * byte-identically. The single-target `appendProbe` above spawns one dry-run
 * per file; batching lets one dry-run answer for a whole set.
 *
 * Restore is all-or-nothing and runs for every file that was written, so a
 * throw part-way through the writes cannot leave the tree dirty. A restore
 * failure outranks any assertion error from `fn` for the reason `appendProbe`
 * gives: a dirty tree poisons every later hash comparison.
 */
function appendProbes(targets, fn) {
  const originals = new Map();
  let result;
  let fnError;
  try {
    for (const target of targets) {
      const original = readFileSync(target);
      originals.set(target, original);
      atomicWrite(
        target,
        Buffer.concat([
          original,
          Buffer.from(`\n<!-- turbo-input-hash-probe ${process.pid}-${Date.now()} -->\n`),
        ])
      );
    }
    result = fn();
  } catch (error) {
    fnError = error;
  } finally {
    for (const [target, original] of originals) atomicWrite(target, original);
  }
  const unrestored = [...originals].filter(([t, o]) => !readFileSync(t).equals(o)).map(([t]) => t);
  if (unrestored.length > 0) {
    throw new Error(`failed to restore byte-identically: ${unrestored.join(", ")}`, {
      cause: fnError,
    });
  }
  if (fnError) throw fnError;
  return result;
}

/**
 * Every package whose `turbo.json` narrows `test`/`test:coverage` inputs so
 * that docs its own vitest suite never reads are not hashed, with those docs.
 *
 * The per-package evidence for each entry — which grep proved the suite reads
 * no `.md`, and which file's one-line append was measured to move the hash
 * before the exclusion landed — stays in the doc comment above that package's
 * `<pkg>TestHashes()` helper below.
 *
 * Three docs are deliberately ABSENT because their own suite does read them,
 * so their edit must move the hash: `services/reservations/CLAUDE.md`,
 * `apps/hospitality/docs/ARCHITECTURE.md` and
 * `apps/gen/docs/template-coverage-audit.md`. Those keep their own
 * `probeAgainstBaseline` probes in the blocks below.
 */
const UNREAD_DOCS = {
  "@mbe/users-service": ["services/users/docs/reference.md"],
  "@mbe/database": ["packages/database/CLAUDE.md"],
  "@mbe/agent-core": ["packages/agent-core/CLAUDE.md", "packages/agent-core/README.md"],
  "@mbe/agent-service": ["services/agent/CLAUDE.md", "services/agent/README.md"],
  "@mbe/reservations-service": [
    "services/reservations/README.md",
    "services/reservations/docs/reference.md",
  ],
  "@mbe/marketing": ["apps/marketing/CLAUDE.md", "apps/marketing/docs/reference.md"],
  "@mbe/hospitality": ["apps/hospitality/README.md", "apps/hospitality/docs/reference.md"],
  "@mbe/rialto-web": ["apps/rialto-web/CLAUDE.md", "apps/rialto-web/README.md"],
  "@mbe/gen": ["apps/gen/README.md", "apps/gen/CLAUDE.md"],
  "@mattbutlerengineering/rialto": [
    "packages/rialto/CLAUDE.md",
    "packages/rialto/specs/badge.spec.md",
  ],
  "@mbe/types": ["packages/types/CLAUDE.md", "packages/types/README.md"],
  "@mbe/service-bootstrap": [
    "packages/service-bootstrap/CLAUDE.md",
    "packages/service-bootstrap/docs/reference.md",
  ],
};

/**
 * `<pkg>#test` and `<pkg>#test:coverage` hashes for EVERY workspace, from one
 * unfiltered dry-run. #12514 measured that a filtered and an unfiltered
 * dry-run report identical hashes (0 missing ids, 0 input-set mismatches), so
 * one unfiltered read replaces the per-package filtered reads it supersedes.
 */
function allTestTaskHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(TURBO_BIN, ["run", "test", "test:coverage", "--dry-run=json"], {
    cwd: ROOT,
    encoding: "utf8",
    env,
    maxBuffer: 64 * 1024 * 1024,
  });
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return Object.fromEntries(tasks.map((task) => [task.taskId, task.hash]));
}

/**
 * Baseline and all-unread-docs-mutated hash maps, read back to back under ONE
 * lock. A baseline taken at describe time and compared with a later hash races
 * `app-lint-covers-e2e.test.mjs`, which appends to `apps/<app>/e2e/*.spec.ts`
 * from a parallel worker (#12229, release PR #12196) — the same reason
 * `probeAgainstBaseline` exists.
 *
 * Mutating all 22 files in one probe is sound BECAUSE of what the test below
 * asserts, and is not sound in general: measured 2026-12-16, the batched
 * append moves no task hash in the repo except `@mbe/scripts#test` and
 * `@mbe/scripts#test:coverage`, whose root `$TURBO_ROOT$/apps/**` and
 * services globs legitimately see every app and service doc (that job's own
 * inputs are pinned by the `@mbe/scripts` block at the top of this file). If a
 * future `turbo.json` edit couples one package's docs to another package's
 * test hash, that test reddens and the coupling has to be explained before
 * this probe can keep batching.
 */
function readUnreadDocsSnapshot() {
  const targets = Object.values(UNREAD_DOCS)
    .flat()
    .map((relative) => join(ROOT, relative));
  return withTurboProbeLock(() => ({
    baseline: allTestTaskHashes(),
    mutated: appendProbes(targets, allTestTaskHashes),
  }));
}

/** Memoised across the describes below: the probe costs two dry-runs. */
let unreadDocsSnapshot;
function unreadDocs() {
  unreadDocsSnapshot ??= readUnreadDocsSnapshot();
  return unreadDocsSnapshot;
}

/** Assert `pkg`'s own two task hashes are byte-identical across the probe. */
function expectUnreadDocsIgnored(pkg) {
  const { baseline, mutated } = unreadDocs();
  for (const taskId of [`${pkg}#test`, `${pkg}#test:coverage`]) {
    if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
    expect({ [taskId]: mutated[taskId] }).toEqual({ [taskId]: baseline[taskId] });
  }
}

describe("one batched probe answers every unread-doc exclusion", () => {
  it(
    "no package's unread-doc edit moves any other package's test hash",
    { timeout: 180_000 },
    () => {
      const { baseline, mutated } = unreadDocs();
      const moved = Object.keys(baseline).filter((id) => baseline[id] !== mutated[id]);
      expect(moved.sort()).toEqual(["@mbe/scripts#test", "@mbe/scripts#test:coverage"]);
    }
  );
});

/**
 * Hospitality's vitest suite must not re-run because a Playwright spec changed.
 *
 * Measured 2026-12-18 (mbe-dev-speed, #10180): `@mbe/hospitality#test:coverage`
 * resolved 1,843 inputs, 91 of them `e2e/*.spec.ts`, because root
 * `turbo.json` gives `test`/`test:coverage` a bare `$TURBO_DEFAULT$`. A
 * one-line append to `e2e/locale-sweep.spec.ts` alone moved the hash
 * (e1092fcd1f92e43b -> c9f888e761d454b1) and replayed all 716 files / 9,790
 * tests — 452 s of a 503 s job, measured on job 154955340097.
 *
 * Vitest never loads a Playwright spec: `apps/hospitality/vitest.config.ts`
 * includes `e2e/fixtures/**`, `e2e/journeys/**`, `e2e/launch-demo/**` and four
 * named `e2e/*.test.ts` files, none of them a `.spec.ts`. The coupling came
 * from two file sweeps that READ the specs — `src/no-utc-today.test.ts`'s E2E
 * half and `e2e/workflow-coverage.test.ts`'s spec-existence case — and both
 * now live in `scripts/check-hospitality-e2e-specs.mjs`, which repo-audit runs
 * uncached on every code pull request. The protections still run and still
 * fail on the same inputs; only the 452 s suite stops paying for them.
 *
 * Re-including the two guarded specs in `inputs` after the negation does NOT
 * work (measured: turbo applies `!` globs as a final filter, so
 * `["!e2e/**\/*.spec.ts", "e2e/locale-sweep.spec.ts"]` resolves to zero spec
 * inputs). Moving the sweeps is therefore the only route, which is why this
 * test pairs the hash assertion with a wiring assertion.
 */
const UNREAD_SPEC = join(ROOT, "apps/hospitality/e2e/rehearsal.spec.ts");
const HOSPITALITY_E2E_CHECK = "scripts/check-hospitality-e2e-specs.mjs";

/** `@mbe/hospitality`'s own two test task hashes from the real dry-run. */
function hospitalityTaskHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/hospitality", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/hospitality#test"),
    coverage: hashOf("@mbe/hospitality#test:coverage"),
  };
}

describe("a Playwright spec edit does not invalidate hospitality's vitest suite", () => {
  it("leaves both hospitality test hashes byte-identical", { timeout: 180_000 }, () => {
    // One lock for baseline, mutation and the A/B/A restore read (#12229):
    // `turbo-lockfile-global-dependency.test.mjs` mutates a GLOBAL hash input
    // from a parallel worker, so a baseline read under its own lock would make
    // this probe's pass evidence about that window instead of the exclusion.
    const { baseline, mutated, restored } = probeWithRestore(UNREAD_SPEC, hospitalityTaskHashes);
    expect(mutated.coverage).toBe(baseline.coverage);
    expect(mutated.test).toBe(baseline.test);
    expect(restored).toEqual(baseline);
  });

  it("keeps both spec-reading protections running, outside the suite", () => {
    const audit = readFileSync(join(ROOT, "scripts/run-repo-audit.mjs"), "utf8");
    expect(audit).toContain(HOSPITALITY_E2E_CHECK);
    // The sweeps must not ALSO stay in the suite: a copy left behind would
    // keep the specs in the hash through the file that reads them.
    const utcToday = readFileSync(join(ROOT, "apps/hospitality/src/no-utc-today.test.ts"), "utf8");
    expect(utcToday).not.toMatch(/e2eFiles\s*\(/);
    const coverage = readFileSync(
      join(ROOT, "apps/hospitality/e2e/workflow-coverage.test.ts"),
      "utf8"
    );
    expect(coverage).not.toMatch(/readdirSync/);
  });
});

/**
 * The one runtime-written input set this guard does NOT yet forbid: each Prisma
 * service's own `src/generated/prisma` tree, hashed into its `build`, `lint`
 * and `typecheck` because root `turbo.json` gives all three a bare `src/**`
 * input and the Prisma client is generated INTO `src/`.
 *
 * It is NOT asserted to be harmless. Whether these may be excluded turns on
 * whether turbo folds the in-graph `db:generate` task hash (which hashes
 * `prisma/schema.prisma`) into its dependents, and `lint`/`typecheck` do not
 * list the schema themselves. Until that is measured, excluding them could let
 * a schema change replay a stale typecheck, so they must STAY hashed. Tracked
 * as a bottleneck row by the `mbe-dev-speed` routine (#10180), refs #10009.
 *
 * That "must stay hashed" is the reason the expectation below is derived from
 * the filesystem instead of being a literal list, and the reason it is an
 * equality rather than a subset check. Three forms were wrong before this one:
 *
 *   - Formatted strings embedding the NUMBER of files Prisma emits ("21") and
 *     an example path. Reddens on a `prisma`/`@prisma/client` bump that emits a
 *     different file set (the WASM-era files here did not exist in the
 *     `.so.node` era), on exactly the dependency-bump pull requests this repo
 *     merges several times a day.
 *   - The same, as bare task IDs. Still reddens wherever the gitignored,
 *     postinstall-generated client is absent — a fresh clone before install,
 *     `pnpm install --ignore-scripts` — because zero offenders then face a
 *     nine-entry expectation.
 *   - A subset check ("nothing OUTSIDE the list"). Immune to both of those, but
 *     it drops the forcing function: appending `"!**` + `/src/generated/**"` to
 *     root `turbo.json`'s `build`/`lint`/`typecheck` inputs would take 63 files
 *     out of nine task hashes and stay GREEN, and nothing else in the repo pins
 *     that the generated client is hashed into a service's typecheck. That edit
 *     is a cache-correctness regression, not list staleness, and it is
 *     plausibly the next change this routine reaches for.
 *
 * Deriving the expectation from `existsSync` separates the two cases the other
 * forms conflated: a service whose client is on disk MUST appear as an
 * offender, and one whose client is absent must not. So an exclusion that
 * un-hashes the client reddens, a turbo release that stopped reporting
 * gitignored-but-hashed inputs reddens, a fourth Prisma service reddens, and a
 * tree with no generated client passes.
 */
/**
 * The Prisma services, read from the tree rather than listed here, so a fourth
 * service cannot redden this test for a reason unrelated to cache
 * correctness. `discoverPrismaServices()` is the repo's single source of truth
 * for the list (`check-destructive-migrations.js`, `.husky/pre-push` and
 * `ci.yml` read the same helper); the package name comes from each service's
 * own `package.json`, so a rename needs no edit here either.
 */
function prismaServices() {
  return discoverPrismaServices().map((dir) => ({
    dir: join("services", dir),
    pkg: JSON.parse(readFileSync(join(ROOT, "services", dir, "package.json"), "utf8")).name,
  }));
}

/** The task IDs that MUST carry Prisma-client inputs, given what is on disk. */
function expectedPrismaClientInputTasks() {
  return prismaServices()
    .filter(({ dir }) => existsSync(join(ROOT, dir, "src/generated/prisma")))
    .flatMap(({ pkg }) => [`${pkg}#build`, `${pkg}#lint`, `${pkg}#typecheck`]);
}

describe("@mbe/scripts turbo task hashes see the suite's real inputs", () => {
  // Locked like the probes: a bare read here can still land inside another
  // worker's mutation window, and every later comparison is against it.
  const baseline = withTurboProbeLock(taskHashes);

  it("resolves no runtime-written paths into the hash (determinism under concurrent runs)", () => {
    // If this fails, an input glob in scripts/turbo.json matches a tree that
    // tooling writes into mid-run -- the hash will flap under an unfiltered
    // `turbo run` in CI even though every filtered local run looks stable.
    const offenders = testTaskInputPaths().filter((p) => RUNTIME_WRITTEN_PATH.test(p));
    expect(offenders).toEqual([]);
  });

  it(
    "resolves no runtime-written paths into ANY task in the workspace",
    { timeout: 180_000 },
    () => {
      // Same property as above, derived from the dry-run's own task list
      // instead of one hardcoded taskId, so a new package or task is covered
      // the day it is added and cannot be silently skipped.
      const offenders = allTaskInputPaths()
        .map(({ taskId, inputs }) => ({
          taskId,
          paths: inputs.filter((p) => RUNTIME_WRITTEN_PATH.test(p)),
        }))
        .filter(({ paths }) => paths.length > 0);
      // Fails closed in BOTH directions, which is the whole point: an extra
      // offender is a new glob hashing build output, and a MISSING one is the
      // Prisma client having stopped being hashed. See the comment on
      // prismaServices() for the three weaker forms this replaced.
      const detail = offenders
        .map(({ taskId, paths }) => `${taskId}: ${paths.length} (e.g. ${paths[0]})`)
        .join("; ");
      expect(
        offenders.map(({ taskId }) => taskId).sort(),
        `runtime-written task inputs: ${detail || "none"}`
      ).toEqual(expectedPrismaClientInputTasks().sort());
    }
  );

  it(
    "test:coverage and test respond to apps/rialto-web/playwright.config.ts",
    { timeout: 120_000 },
    () => {
      const mutated = withAppendedProbe(PLAYWRIGHT_CONFIG, taskHashes);
      expect(mutated.coverage).not.toBe(baseline.coverage);
      expect(mutated.test).not.toBe(baseline.test);
      // A/B/A: after the byte-checked restore the hash must return to baseline,
      // proving the difference above came from the probe, not ambient churn.
      expect(withTurboProbeLock(taskHashes)).toEqual(baseline);
    }
  );

  it(
    "test and test:coverage respond to a package tsconfig (typecheck-covers-tests reads them)",
    { timeout: 120_000 },
    () => {
      const mutated = withAppendedProbe(PACKAGE_TSCONFIG, taskHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
      expect(withTurboProbeLock(taskHashes)).toEqual(baseline);
    }
  );

  it("test and test:coverage respond to the package's own sources", { timeout: 120_000 }, () => {
    const mutated = withAppendedProbe(OWN_SOURCE, taskHashes);
    expect(mutated.test).not.toBe(baseline.test);
    expect(mutated.coverage).not.toBe(baseline.coverage);
    expect(withTurboProbeLock(taskHashes)).toEqual(baseline);
  });

  /**
   * `scripts/README.md` is the only `.md` file directly under `scripts/`
   * (`find scripts -maxdepth 2 -iname '*.md'`), and no test or check script in
   * this package ever reads it (verified:
   * `grep -rn "scripts/README" scripts/__tests__ scripts/*.mjs scripts/*.js`
   * is empty). Unlike the rest of this suite — which genuinely reads dozens of
   * `.md` files OUTSIDE the package (`docs/routines/*.md`,
   * `.claude/agents/*.md`, `docs/scheduled-tasks.md`, ...), which is why
   * `@mbe/scripts` is excluded from `MD_INPUT_PACKAGES`'s blanket check below
   * — this one in-package file is a pure doc-freshness edit with nothing in
   * the 548-file suite asserting on it. Root `tasks.test(:coverage).inputs`
   * being `$TURBO_DEFAULT$` means it is hashed anyway: measured, a one-line
   * append moved the dry-run hash (`ab26c7e17496301b` -> `66e2718e839bad20`)
   * and would replay the whole suite on a README typo fix with no code
   * change. Fix: a package-relative `!README.md` negation, not the blanket
   * `MD_INPUT_PACKAGES` shape, since this package's other `.md` reads must
   * keep busting the cache.
   */
  it(
    "test and test:coverage ignore scripts/README.md (unread by the suite)",
    { timeout: 120_000 },
    () => {
      const mutated = withAppendedProbe(OWN_README, taskHashes);
      expect(mutated.test).toBe(baseline.test);
      expect(mutated.coverage).toBe(baseline.coverage);
      expect(withTurboProbeLock(taskHashes)).toEqual(baseline);
    }
  );
});

/**
 * Root `globalCacheInputs.files` resolved from one dry-run (nothing executes,
 * nothing caches). Unlike a task's own `inputs`, `globalDependencies` is an
 * explicit glob with no `$TURBO_DEFAULT$` .gitignore respect, so a path a
 * build/test tool writes under it at runtime gets hashed into EVERY task in
 * the workspace once it exists on disk.
 */
function globalCacheInputFiles() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "--filter=@mbe/scripts", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  return Object.keys(JSON.parse(stdout).globalCacheInputs.files);
}

/**
 * `packages/config/**` in root `globalDependencies` (turbo.json) is an
 * explicit glob and does not respect `.gitignore` -- the same hole #4644
 * fixed for task-level `inputs` (rule 7's shape, generalised to the global
 * list). `@mbe/config`'s own `test:coverage`/`lint` write
 * `packages/config/coverage/**`, `packages/config/.turbo/turbo-*.log` and
 * `packages/config/test-results/junit.xml`, all gitignored; once any of them
 * exists on disk the global hash picks it up and rotates EVERY task hash in
 * the workspace on no source change. Reproduced: creating
 * `packages/config/coverage/base.css` adds it to `globalCacheInputs.files`
 * and moves `@mbe/scripts#test`'s hash.
 */
describe("global dependency inputs ignore paths packages/config writes at runtime", () => {
  const PLANTED = join(ROOT, "packages/config/coverage/turbo-input-probe.css");
  // Stands in for @mbe/config's own coverage-final.json, written by a
  // concurrent `test:coverage` task into this same directory on CI's "rest"
  // leg (ci.yml runs `turbo test:coverage` over several packages' tasks in
  // one invocation). Teardown must survive it (#10750 follow-up).
  const SIBLING = join(ROOT, "packages/config/coverage/sibling-coverage-output.json");

  it("resolves no runtime-written packages/config paths into the global hash, without deleting a concurrent writer's output", () => {
    mkdirSync(dirname(PLANTED), { recursive: true });
    writeFileSync(PLANTED, "body{color:red}");
    writeFileSync(SIBLING, "{}");
    try {
      const offenders = globalCacheInputFiles().filter(
        (p) => p.startsWith("packages/config/") && RUNTIME_WRITTEN_PATH.test(p)
      );
      expect(offenders).toEqual([]);
    } finally {
      rmSync(PLANTED, { force: true });
    }
    // The teardown above must remove only the file this test planted, never
    // the shared `coverage/` directory `@mbe/config`'s own task writes into.
    expect(existsSync(SIBLING)).toBe(true);
    rmSync(SIBLING, { force: true });
  });

  it("still resolves packages/config's own tracked source into the global hash", () => {
    const files = globalCacheInputFiles();
    expect(files).toContain("packages/config/package.json");
  });
});

/**
 * EVERY `#typecheck` task hash in the workspace, from one unfiltered dry-run.
 *
 * turbo reports every task's hash whether or not a `--filter` names it, which
 * is what lets one read answer all three app packages the probes below assert
 * on. Measured 2026-12-17 on this 4-vCPU box: `--filter=@mbe/hospitality`
 * 144 ms, `--filter=@mbe/rialto-web` 114 ms, unfiltered 179 ms — so one
 * unfiltered read is cheaper than the two filtered reads it replaces, and the
 * seven probes drop from 21 dry-runs to 9.
 */
function allTypecheckHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache, even if CI has one configured.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(TURBO_BIN, ["run", "typecheck", "--dry-run=json"], {
    cwd: ROOT,
    encoding: "utf8",
    env,
    maxBuffer: 256 * 1024 * 1024,
  });
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return Object.fromEntries(tasks.map((task) => [task.taskId, task.hash]));
}

/**
 * docs/fixes/test-typecheck-coverage PR5 brought apps' e2e/ and root-level
 * tests under `typecheck` (each app's tsconfig.e2e.json). Root inputs used to
 * be src/scripts only, so an edit to just an e2e spec replayed a cached green
 * typecheck (measured: hash unchanged). Root turbo.json now adds `e2e/**` and
 * `*.ts`; hospitality and rialto-web add the out-of-package JS their e2e
 * imports via allowJs (apps/<app>/turbo.json). gen exercises the root config,
 * the other two their package configs.
 */
const TYPECHECK_PROBES = [
  ["@mbe/gen", "apps/gen/e2e/auth.spec.ts"],
  ["@mbe/hospitality", "apps/hospitality/e2e/auth.spec.ts"],
  ["@mbe/hospitality", "apps/hospitality/vite.manualChunks.test.ts"],
  ["@mbe/hospitality", "scripts/venue-journey/report.mjs"],
  ["@mbe/rialto-web", "apps/rialto-web/e2e/theme.spec.ts"],
  ["@mbe/rialto-web", "apps/rialto-web/token-count.config.test.ts"],
  ["@mbe/rialto-web", "infrastructure/worker/csp.js"],
];

/**
 * Baseline, one mutation per probe file, and the A/B/A restore read — all
 * inside ONE lock.
 *
 * Each file is still appended to, hashed and restored ON ITS OWN, so a hash
 * move is attributable to exactly that file; what the single lock adds is
 * that no other worker can edit a hashed input between the baseline and any
 * of the readings taken against it. Two of these targets
 * (`apps/<app>/e2e/<name>.spec.ts`) are the very file class `app-lint-covers-e2e.test.mjs`
 * appends to from a parallel worker, which is the race #12229 was filed for:
 * before this helper the baseline and the mutated read each took their own
 * lock, so that worker could land in between and the assertion would hold or
 * break for a reason the probe never caused.
 *
 * The final `restored` read is the A/B/A: after `appendProbe`'s byte-checked
 * restore every hash must be back at baseline, proving the moves above came
 * from the probes and not from ambient churn.
 */
function readTypecheckProbeSnapshot() {
  return withTurboProbeLock(() => {
    const baseline = allTypecheckHashes();
    const mutated = new Map(
      TYPECHECK_PROBES.map(([, file]) => [file, appendProbe(join(ROOT, file), allTypecheckHashes)])
    );
    return { baseline, mutated, restored: allTypecheckHashes() };
  });
}

/** Memoised across the probes below: the snapshot costs nine dry-runs. */
let typecheckProbeSnapshot;
function typecheckProbes() {
  typecheckProbeSnapshot ??= readTypecheckProbeSnapshot();
  return typecheckProbeSnapshot;
}

describe("app typecheck hashes see e2e/, root-level tests, and allowJs imports", () => {
  it.each(TYPECHECK_PROBES)("%s#typecheck responds to %s", { timeout: 300_000 }, (pkg, file) => {
    const { baseline, mutated, restored } = typecheckProbes();
    const taskId = `${pkg}#typecheck`;
    // Never read an absent task as "unchanged": a renamed or dropped task id
    // would otherwise compare undefined with undefined and pass vacuously.
    if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
    expect(mutated.get(file)[taskId]).not.toBe(baseline[taskId]);
    expect(restored[taskId]).toBe(baseline[taskId]);
  });
});

/** `<pkg>#build`'s dry-run hash (nothing executes, nothing caches). */
function buildHash(pkg) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(TURBO_BIN, ["run", "build", `--filter=${pkg}`, "--dry-run=json"], {
    cwd: ROOT,
    encoding: "utf8",
    env,
    maxBuffer: 64 * 1024 * 1024,
  });
  const task = JSON.parse(stdout).tasks.find((t) => t.taskId === `${pkg}#build`);
  if (!task) throw new Error(`dry-run has no task ${pkg}#build`);
  return task.hash;
}

/**
 * `@mattbutlerengineering/rialto`'s build runs `tsx scripts/generate-all.ts` after vite, but the
 * root build inputs are `src/**` plus config, so a generator-only edit replayed
 * a cached build with stale generated artifacts (docs/backlog.md seed, from
 * maintenance:test-typecheck-coverage). packages/rialto/turbo.json adds scripts/.
 */
describe("rialto build hash sees its generator scripts", () => {
  it(
    "@mattbutlerengineering/rialto#build responds to scripts/generate-all.ts",
    { timeout: 120_000 },
    () => {
      const file = join(ROOT, "packages/rialto/scripts/generate-all.ts");
      const { baseline, mutated, restored } = probeWithRestore(file, () =>
        buildHash("@mattbutlerengineering/rialto")
      );
      expect(mutated).not.toBe(baseline);
      expect(restored).toBe(baseline);
    }
  );
});

/**
 * `@mbe/rialto-plugin` has no `src/`, only `scripts/generate-reference.ts`
 * (its `build` is `pnpm generate` = that script). Root build inputs are
 * `src/**` plus config, so a generator-only edit replayed a cached build with
 * a stale `generated/component-reference.md` — the same defect the comment
 * above fixed for `packages/rialto`. packages/rialto-plugin/turbo.json adds
 * scripts/.
 */
describe("rialto-plugin build hash sees its generator script", () => {
  it(
    "@mbe/rialto-plugin#build responds to scripts/generate-reference.ts",
    { timeout: 120_000 },
    () => {
      const file = join(ROOT, "packages/rialto-plugin/scripts/generate-reference.ts");
      const { baseline, mutated, restored } = probeWithRestore(file, () =>
        buildHash("@mbe/rialto-plugin")
      );
      expect(mutated).not.toBe(baseline);
      expect(restored).toBe(baseline);
    }
  );
});

/**
 * A Package Configuration's `inputs` REPLACES the root array unless it opts in
 * with `$TURBO_EXTENDS$`. The overrides above (hospitality, rialto-web,
 * rialto-catalog) only add out-of-package files, so a copied root list would
 * silently stop tracking root changes: add a test location to root
 * `tasks.typecheck.inputs` and those packages keep the old list, and a cached
 * (or CI remote-cached) green typecheck replays over an unhashed edit. Today's
 * file hashes cannot show that future drift, so this one check reads the
 * config: every package-level typecheck override must extend the root list.
 */
describe("package-level typecheck inputs extend the root list", () => {
  const overrides = execFileSync("git", ["ls-files", "-z", "--", "*turbo.json"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\0")
    .filter((f) => f && f !== "turbo.json")
    .map((f) => [f, JSON.parse(readFileSync(join(ROOT, f), "utf8")).tasks?.typecheck?.inputs])
    .filter(([, inputs]) => inputs !== undefined);

  it("finds the known overrides (the probe itself works)", () => {
    expect(overrides.map(([f]) => f)).toEqual(
      expect.arrayContaining([
        "apps/hospitality/turbo.json",
        "apps/rialto-web/turbo.json",
        "packages/rialto-catalog/turbo.json",
      ])
    );
  });

  it.each(overrides)("%s starts its typecheck inputs with $TURBO_EXTENDS$", (_file, inputs) => {
    expect(inputs[0]).toBe("$TURBO_EXTENDS$");
  });
});

/**
 * `@mbe/users-service` has no vitest file that reads a `.md` file (verified by
 * `grep -rl '\.md' --include='*.test.ts' services/users/src`, empty): its
 * `CLAUDE.md`, `README.md`, `AGENTS.md`, `docs/reference.md`, `docs/RUNBOOK.md`
 * and `.claude/**` notes cannot change what the suite asserts. Root
 * `tasks.test.inputs` is bare `$TURBO_DEFAULT$`, so a docs-only edit still
 * replayed a full `test`/`test:coverage` run with no code change (measured:
 * dry-run hash moved from a one-line append to `docs/reference.md`).
 * `services/users/turbo.json` narrows both tasks' inputs with a
 * package-relative negation, not a blanket content exclusion (the second test
 * below pins that a real source edit still reddens the cache).
 */
function usersTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/users-service", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/users-service#test"),
    coverage: hashOf("@mbe/users-service#test:coverage"),
  };
}

describe("@mbe/users-service test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (docs/reference.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/users-service");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "services/users/src/app.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, usersTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/database` has no vitest file that reads a `.md` file (verified by
 * `grep -rl '\.md' --include='*.test.ts' packages/database/src`, empty): its
 * only `.md` file, `CLAUDE.md`, cannot change what the suite asserts. Root
 * `tasks.test.inputs` is bare `$TURBO_DEFAULT$`, so a docs-only edit still
 * replayed a full `test`/`test:coverage` run with no code change (measured:
 * dry-run hash moved from a one-line append to `CLAUDE.md`). Same defect and
 * same fix shape as `@mbe/users-service` above: `packages/database/turbo.json`
 * narrows both tasks' inputs with a package-relative negation, not a blanket
 * content exclusion (the second test below pins that a real source edit
 * still reddens the cache).
 */
function databaseTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/database", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/database#test"),
    coverage: hashOf("@mbe/database#test:coverage"),
  };
}

describe("@mbe/database test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/database");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/database/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, databaseTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/agent-core` has no vitest file that reads either of its own `.md`
 * files from disk (verified: no `readFileSync`/`readFile` call anywhere under
 * `packages/agent-core/src` resolves to its own `CLAUDE.md` or `README.md` —
 * `prompt-builder.test.ts`'s "returns file content when CLAUDE.md exists"
 * mocks `node:fs`/`node:fs/promises` wholesale, and every other `.md` hit in
 * the suite is a filename string handed to a classifier as fixture data, not
 * a real file read). Root `tasks.test(:coverage).inputs` is bare
 * `$TURBO_DEFAULT$`, so a docs-only edit to either file still replayed the
 * full suite with no code change (measured: dry-run hash moved from a
 * one-line append to `CLAUDE.md`). Same defect and same fix shape as
 * `@mbe/database` and `@mbe/users-service` above: `packages/agent-core/turbo.json`
 * narrows both tasks' inputs with a package-relative negation, not a blanket
 * content exclusion (the second test below pins that a real source edit
 * still reddens the cache).
 */
function agentCoreTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/agent-core", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/agent-core#test"),
    coverage: hashOf("@mbe/agent-core#test:coverage"),
  };
}

describe("@mbe/agent-core test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, README.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/agent-core");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/agent-core/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, agentCoreTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/agent-service` has no vitest file that reads any of its own `.md`
 * files from disk (verified: no `readFileSync`/`readFile` call anywhere under
 * `services/agent/src` resolves to a `.md` path — every `.md` hit in the
 * suite, e.g. `gen-text-scrub.test.ts`'s and
 * `gen-onboarding-kill-test.live.test.ts`'s, is a path named in a comment,
 * not a real file read). Root `tasks.test(:coverage).inputs` is bare
 * `$TURBO_DEFAULT$`, so a docs-only edit to `CLAUDE.md`, `README.md`,
 * `AGENTS.md`, `docs/reference.md`, `docs/RUNBOOK.md` or `.claude/**` still
 * replayed the full suite with no code change (measured: dry-run hash moved
 * from a one-line append to `README.md`). Same defect and same fix shape as
 * `@mbe/database`, `@mbe/users-service` and `@mbe/agent-core` above:
 * `services/agent/turbo.json` narrows both tasks' inputs with a
 * package-relative negation, not a blanket content exclusion (the second test
 * below pins that a real source edit still reddens the cache).
 */
function agentServiceTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/agent-service", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/agent-service#test"),
    coverage: hashOf("@mbe/agent-service#test:coverage"),
  };
}

describe("@mbe/agent-service test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, README.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/agent-service");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "services/agent/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, agentServiceTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/reservations-service` is NOT a blanket case: unlike the packages
 * above, `src/services/rls-force-coverage.test.ts` genuinely
 * `readFileSync`s this package's own `CLAUDE.md` (and an out-of-package ADR
 * file) to assert its content, so a `CLAUDE.md` edit must keep busting the
 * cache. But `grep -rn readFileSync services/reservations/src | grep -i
 * '\.md'` shows that is the ONLY `.md` file any test reads — `README.md`,
 * `AGENTS.md`, `docs/reference.md`, `docs/RUNBOOK.md` and
 * `.claude/skills/**`/`.claude/memory/**` are all comment-only hits, never a
 * real read. Root `tasks.test(:coverage).inputs` is bare `$TURBO_DEFAULT$`,
 * so a docs-only edit to any of THOSE files still replayed the full suite
 * with no code change (measured: dry-run hash moved from a one-line append
 * to `README.md`). Fix: `services/reservations/turbo.json` narrows both
 * tasks' inputs with package-relative negations naming only the files no
 * test reads, leaving `CLAUDE.md` un-negated so its own coverage test keeps
 * working.
 */
function reservationsTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/reservations-service", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/reservations-service#test"),
    coverage: hashOf("@mbe/reservations-service#test:coverage"),
  };
}

describe("@mbe/reservations-service test/test:coverage hashes ignore unread docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (README.md, docs/reference.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/reservations-service");
    }
  );

  it(
    "an edit to CLAUDE.md still moves the hash (rls-force-coverage.test.ts reads it)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "services/reservations/CLAUDE.md");
      const { baseline, mutated } = probeAgainstBaseline(target, reservationsTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "services/reservations/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, reservationsTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/marketing` has no vitest file that reads a `.md` file from disk
 * (verified: `grep -rn "readFileSync\|\.md['\"]" --include="*.test.ts*"
 * apps/marketing/src` finds one hit, `FactorySection.test.tsx` asserting a
 * GitHub URL *string* that contains `AGENTS.md`, never a real file read).
 * `apps/marketing/turbo.json`'s `test`/`test:coverage` inputs extend root's
 * `$TURBO_DEFAULT$`, so a docs-only edit to `CLAUDE.md`, `README.md` or
 * `docs/reference.md` still replayed the full suite with no code change.
 * Same defect and fix shape as `@mbe/database`, `@mbe/users-service`,
 * `@mbe/agent-core` and `@mbe/agent-service` above: a blanket markdown
 * content exclusion (the second test below pins that a real source edit
 * still reddens the cache).
 */
function marketingTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/marketing", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/marketing#test"),
    coverage: hashOf("@mbe/marketing#test:coverage"),
  };
}

describe("@mbe/marketing test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, docs/reference.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/marketing");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/marketing/src/App.tsx");
      const { baseline, mutated } = probeAgainstBaseline(target, marketingTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/hospitality` is NOT a blanket case: unlike `@mbe/rialto-web` below,
 * `src/sse-events-docs.test.ts` genuinely `readFileSync`s this package's own
 * `docs/ARCHITECTURE.md` to assert its "Event Types Reference" table matches
 * `SSE_EVENT_NAMES`, so an `ARCHITECTURE.md` edit must keep busting the
 * cache. But `grep -rln readFileSync apps/hospitality --include="*.ts"
 * --include="*.tsx" | xargs grep -l "\.md"` shows every other `.md` hit
 * across its test files is a comment referencing a doc (`ux.md`,
 * `architecture.md`, `ui-quality.md`) in prose, never a real file read.
 * Root `tasks.test(:coverage).inputs` is bare `$TURBO_DEFAULT$`, so a
 * docs-only edit to `README.md`, `CLAUDE.md`, `AGENTS.md` or any other doc
 * under `docs/` still replayed the full suite with no code change
 * (measured: dry-run hash moved from a one-line append to `README.md`). Fix:
 * `apps/hospitality/turbo.json` narrows both tasks' inputs with a blanket
 * markdown negation, then re-adds `docs/ARCHITECTURE.md` so its own coverage
 * test keeps working. Same shape as `@mbe/reservations-service` above.
 */
function hospitalityTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/hospitality", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/hospitality#test"),
    coverage: hashOf("@mbe/hospitality#test:coverage"),
  };
}

describe("@mbe/hospitality test/test:coverage hashes ignore unread docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (README.md, docs/reference.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/hospitality");
    }
  );

  it(
    "an edit to docs/ARCHITECTURE.md still moves the hash (sse-events-docs.test.ts reads it)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/hospitality/docs/ARCHITECTURE.md");
      const { baseline, mutated } = probeAgainstBaseline(target, hospitalityTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/hospitality/src/sse-events-docs.test.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, hospitalityTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/rialto-web` has no vitest file that reads a `.md` file from disk
 * (verified: `grep -rn "readFileSync\|\.md['\"]" --include="*.test.ts*"
 * apps/rialto-web/src` finds nothing). `apps/rialto-web/turbo.json`'s
 * `test`/`test:coverage` inputs extend root's `$TURBO_DEFAULT$` plus two
 * out-of-package files, so a docs-only edit to `CLAUDE.md`, `README.md` or
 * `AGENTS.md` still replayed the full suite with no code change. Same defect
 * and fix shape as `@mbe/marketing` above: a blanket markdown content
 * exclusion (the second test below pins that a real source edit still
 * reddens the cache).
 */
function rialtoWebTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/rialto-web", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/rialto-web#test"),
    coverage: hashOf("@mbe/rialto-web#test:coverage"),
  };
}

describe("@mbe/rialto-web test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, README.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/rialto-web");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/rialto-web/src/ThemeContext.tsx");
      const { baseline, mutated } = probeAgainstBaseline(target, rialtoWebTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/gen` is NOT a blanket case: unlike `@mbe/rialto-web` above,
 * `src/components/TemplateGallery.coverage.test.tsx` genuinely `readFileSync`s
 * this package's own `docs/template-coverage-audit.md` to assert every
 * claim's phrase is still present in the template prompt it names, so a
 * `template-coverage-audit.md` edit must keep busting the cache. But `grep -rn
 * readFileSync apps/gen/src | grep -i '\.md'` shows that is the only `.md`
 * file any test reads — `README.md` and `CLAUDE.md` are never read. Root
 * `tasks.test(:coverage).inputs` is bare `$TURBO_DEFAULT$`, so a docs-only
 * edit to either of those still replayed the full suite with no code change
 * (measured: dry-run hash moved from a one-line append to `README.md`,
 * mbe-hourly-fix 2026-12-15). Fix: `apps/gen/turbo.json` narrows both tasks'
 * inputs with package-relative negations naming only the two files no test
 * reads, leaving `docs/template-coverage-audit.md` un-negated so its own
 * coverage test keeps working. Same shape as `@mbe/reservations-service` and
 * `@mbe/hospitality` above.
 */
function genTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/gen", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/gen#test"),
    coverage: hashOf("@mbe/gen#test:coverage"),
  };
}

describe("@mbe/gen test/test:coverage hashes ignore unread docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (README.md, CLAUDE.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/gen");
    }
  );

  it(
    "an edit to docs/template-coverage-audit.md still moves the hash (TemplateGallery.coverage.test.tsx reads it)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/gen/docs/template-coverage-audit.md");
      const { baseline, mutated } = probeAgainstBaseline(target, genTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/gen/src/App.tsx");
      const { baseline, mutated } = probeAgainstBaseline(target, genTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mattbutlerengineering/rialto` has no vitest file that reads a `.md` file
 * from disk (verified: every `readFileSync`/`readFile(` call under
 * `packages/rialto/src` whose line also mentions `.md` reads a `.css` or
 * `.ts` fixture — `verification.md`/`ux.md`/`defect.md` are comment
 * citations, not read paths — and `noise-floor-coverage.test.ts`'s
 * `SPEC_PATH` resolves to `visual.spec.ts`, not a spec markdown file).
 * `packages/rialto/turbo.json` only overrode the `build` task, so `test`/
 * `test:coverage` fell through to root's bare `$TURBO_DEFAULT$`, hashing all
 * 44 of the package's markdown files (`CLAUDE.md`, `README.md`,
 * `CHANGELOG.md`, `docs/**`, 20 unread `specs/*.spec.md` files) into every
 * run of its 293 test files. Same defect and same fix shape as
 * `@mbe/rialto-web` above: the package `turbo.json` narrows both tasks'
 * inputs with a markdown-negation glob (the second test below pins that a
 * real source edit still reddens the cache).
 */
function rialtoTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mattbutlerengineering/rialto", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mattbutlerengineering/rialto#test"),
    coverage: hashOf("@mattbutlerengineering/rialto#test:coverage"),
  };
}

describe("@mattbutlerengineering/rialto test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, specs/badge.spec.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mattbutlerengineering/rialto");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/rialto/src/components/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, rialtoTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/types` has no vitest file that reads a `.md` file (verified by
 * `grep -rl '\.md' --include='*.test.ts' packages/types/src`: the one hit,
 * `endpoints/guests.test.ts:8`, is a comment naming `defect.md`, not a file
 * read). Root `tasks.test(:coverage).inputs` is bare `$TURBO_DEFAULT$`, so a
 * docs-only edit to either `CLAUDE.md` or `README.md` still replayed all 58
 * test files with no code change (measured: dry-run hash moved from a
 * one-line append to `CLAUDE.md`). Same defect and same fix shape as
 * `@mbe/database` and `@mbe/agent-core` above: `packages/types/turbo.json`
 * narrows both tasks' inputs with a package-relative negation, not a blanket
 * content exclusion (the second test below pins that a real source edit
 * still reddens the cache).
 */
function typesTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/types", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/types#test"),
    coverage: hashOf("@mbe/types#test:coverage"),
  };
}

describe("@mbe/types test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, README.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/types");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/types/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, typesTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * `@mbe/service-bootstrap` has no vitest file that reads either of its own
 * `.md` files from disk (verified: `grep -rln "readFileSync.*\.md\|\.md['\"]"
 * --include="*.test.*" packages/service-bootstrap/src` is empty). Root
 * `tasks.test(:coverage).inputs` is bare `$TURBO_DEFAULT$`, so a docs-only
 * edit to `CLAUDE.md` or `docs/reference.md` still replayed all 32 test
 * files with no code change (measured: dry-run hash moved from a one-line
 * append to `CLAUDE.md`). This package is a shared dependency of all three
 * services (agent, reservations, users), so every docs edit here busts its
 * own 32-file suite for nothing. Same defect and same fix shape as
 * `@mbe/agent-core` and `@mbe/agent-service` above: `packages/service-bootstrap/turbo.json`
 * narrows both tasks' inputs with a package-relative negation, not a blanket
 * content exclusion (the second test below pins that a real source edit
 * still reddens the cache).
 */
function serviceBootstrapTestHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "test", "test:coverage", "--filter=@mbe/service-bootstrap", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const { tasks } = JSON.parse(stdout);
  const hashOf = (taskId) => {
    const task = tasks.find((t) => t.taskId === taskId);
    if (!task) throw new Error(`dry-run has no task ${taskId}`);
    return task.hash;
  };
  return {
    test: hashOf("@mbe/service-bootstrap#test"),
    coverage: hashOf("@mbe/service-bootstrap#test:coverage"),
  };
}

describe("@mbe/service-bootstrap test/test:coverage hashes ignore its own docs", () => {
  it(
    "markdown-only edits to its unread docs leave the hash unchanged (CLAUDE.md, docs/reference.md)",
    { timeout: 120_000 },
    () => {
      expectUnreadDocsIgnored("@mbe/service-bootstrap");
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/service-bootstrap/src/index.ts");
      const { baseline, mutated } = probeAgainstBaseline(target, serviceBootstrapTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});

/**
 * Ten more packages had the same defect as the ones above: root `test` /
 * `test:coverage` inputs are a bare `$TURBO_DEFAULT$`, so every tracked `.md`
 * file in the package busts the cache on an edit no test reads. Verified
 * empty for all ten: `grep -rl '\.md' --include='*.test.ts' --include='*.test.tsx'
 * --include='*.test.mjs' <dir>` (measured on `packages/rialto-catalog`: the
 * `@mbe/rialto-catalog#test` dry-run hash moved from a one-line append to
 * `CLAUDE.md` before the `turbo.json` fix in this PR). Unlike the hash-probe
 * tests above, this asserts the resolved input set directly instead of
 * mutating files, since the claim is "no `.md` path is ever hashed here", not
 * "this one file doesn't move the hash".
 *
 * `@mbe/cli`, `@mbe/hospitality`, `@mbe/infrastructure`,
 * `@mbe/reservations-service`, `@mbe/gen` and `@mbe/scripts` are NOT in this
 * list: each has at least one test that reads a `.md` file (e.g. `@mbe/gen`'s
 * `TemplateGallery.coverage.test.tsx` reads `docs/template-coverage-audit.md`
 * by path), so narrowing their inputs needs a per-file negation, not a
 * blanket one — left for a future fire.
 *
 * `@mbe/api-client` was wrongly left out of that list in the same PR: its one
 * `.md` grep hit (`guests-query.test.ts`) is a comment citing "review.md", not
 * a `readFileSync`/`readFile` call, so the blanket negation applies to it too.
 *
 * mbe-hourly-fix mechanism-backlog audit (2026-12-13): nine more packages
 * already carry the identical blanket `"!**\/*.md"` fix in their own
 * `turbo.json` (one, `packages/types`, even says in its own comment "Pinned
 * by scripts/__tests__/turbo-task-inputs.test.mjs" — a false claim until now)
 * but were never added here, so a regression reintroducing `.md` as a hashed
 * input would go uncaught. Verified empty the same way as the ten above, with
 * the two cross-package exceptions noted: `packages/agent-core`'s
 * `reviewer-read-only-clause.test.ts` and `agent-references.test.ts` do read
 * `.claude/agents/*.md`, but from `REPO_ROOT`, outside this package, so the
 * package-relative `!**\/*.md` glob here never touches those files.
 *
 * mbe-hourly-fix follow-up (same day): the "NOT in this list" paragraph above
 * wrongly grouped `@mbe/infrastructure` with the packages that have a real
 * `.md` read. `grep -rn '\.md' infrastructure/pulumi --include='*.ts'` has
 * exactly one hit, `index.test.ts:634`, and it is a comment citing
 * `docs/fixes/rialto-web-usage-instrumentation/defect.md`, not a
 * `readFileSync`/`readFile` call — the same false-positive shape as
 * `@mbe/api-client`'s "review.md" comment above. Measured: with no
 * `infrastructure/pulumi/turbo.json`, `@mbe/infrastructure#test`'s dry-run
 * hash moved from `b16fdec36fe86e65` to `004d6ddcdffed746` from a one-line
 * append to `infrastructure/pulumi/README.md`. `infrastructure/pulumi/turbo.json`
 * now carries the same blanket fix, so it belongs in this list too.
 *
 * mbe-hourly-fix follow-up (2026-12-15): the "NOT in this list" paragraph
 * above also wrongly grouped `@mbe/cli` with the packages that have a real
 * `.md` read inside the package. `check-adr.test.ts` does `readFileSync` a
 * real ADR file, but via `new URL("../../../../docs/adr/ADR-001-rialto-over-
 * tailwind.md", import.meta.url)` — four levels up from `tools/cli/src/
 * __tests__/`, i.e. the repo-root `docs/adr/`, outside this package. A
 * package-relative `!**\/*.md` glob never touches a path outside the package,
 * and that path was never part of `tools/cli`'s hash in the first place
 * (root `tasks.test.inputs` is bare `$TURBO_DEFAULT$`, which only walks the
 * package's own tree) — same false-positive shape as `@mbe/api-client` and
 * `@mbe/infrastructure` above. `grep -rn readFileSync tools/cli/src` has no
 * other `.md` hit, so none of this package's own three `.md` files
 * (`README.md`, `CLAUDE.md`, `docs/reference.md`) is ever read. Measured:
 * with no `tools/cli/turbo.json`, `@mbe/cli#test`'s dry-run hash moved from a
 * one-line append to `README.md`. `tools/cli/turbo.json` now carries the same
 * blanket fix, so it belongs in this list too. `@mbe/gen` stays out: its
 * `docs/template-coverage-audit.md` read is genuinely inside the package (see
 * the dedicated `@mbe/gen` describe block above), so it keeps the per-file
 * negation shape instead.
 */
const MD_INPUT_PACKAGES = [
  "@mattbutlerengineering/rialto",
  "@mbe/acmm",
  "@mbe/agent-core",
  "@mbe/agent-service",
  "@mbe/api-client",
  "@mbe/auth",
  "@mbe/availability",
  "@mbe/cancellation-policy",
  "@mbe/cli",
  "@mbe/config",
  "@mbe/database",
  "@mbe/gh-client",
  "@mbe/infrastructure",
  "@mbe/marketing",
  "@mbe/rialto-catalog",
  "@mbe/rialto-web",
  "@mbe/sentry",
  "@mbe/service-bootstrap",
  "@mbe/site-nav",
  "@mbe/types",
  "@mbe/ui-quality-capture",
  "@mbe/users-service",
];

/**
 * Resolved input paths of EVERY `test` / `test:coverage` task in the
 * workspace, from one unfiltered dry-run.
 *
 * turbo reports a task's resolved inputs whether or not a `--filter` names it,
 * so one dry-run answers all 44 task ids the list below asserts on. Measured
 * 2026-12-16 on a 4-vCPU box: 22 filtered spawns 1,796 ms against 348 ms here,
 * with byte-identical input sets for all 44 ids. Batching is also strictly
 * stronger than the per-package form it replaces — one consistent snapshot
 * instead of 22 reads taken at 22 different moments. Pinned by
 * `turbo-task-inputs-md-snapshot.test.mjs`.
 *
 * Read-only, and nothing in this suite mutates a `turbo.json`, so memoising it
 * across these tests is outside #12229's baseline rule: that rule governs task
 * HASHES read across a mutation, and `appendProbe` only appends to files that
 * are already tracked, so no concurrent worker can add or remove a `.md` input
 * while this snapshot is in hand.
 */
let testTaskInputsByTaskId;

function mdInputPaths(taskId) {
  if (!testTaskInputsByTaskId) {
    const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
    delete env.TURBO_TOKEN;
    delete env.TURBO_TEAM;
    const stdout = execFileSync(TURBO_BIN, ["run", "test", "test:coverage", "--dry-run=json"], {
      cwd: ROOT,
      encoding: "utf8",
      env,
      maxBuffer: 256 * 1024 * 1024,
    });
    const { tasks } = JSON.parse(stdout);
    testTaskInputsByTaskId = Object.fromEntries(
      tasks.map((t) => [t.taskId, Object.keys(t.inputs ?? {})])
    );
  }
  const inputs = testTaskInputsByTaskId[taskId];
  // Never fall back to an empty list: the assertion below ("no .md path
  // resolves") is vacuously true of one, so a package whose task id vanished
  // would silently stop being guarded.
  if (!inputs) throw new Error(`the dry-run snapshot has no task ${taskId}`);
  return inputs;
}

describe.each(MD_INPUT_PACKAGES)("%s test/test:coverage inputs ignore markdown", (pkg) => {
  it("resolves no .md paths", { timeout: 120_000 }, () => {
    expect(mdInputPaths(`${pkg}#test`).filter((p) => p.endsWith(".md"))).toEqual([]);
    expect(mdInputPaths(`${pkg}#test:coverage`).filter((p) => p.endsWith(".md"))).toEqual([]);
  });
});
