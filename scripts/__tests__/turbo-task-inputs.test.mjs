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
 * guards (`visual-tolerance-guard.test.mjs`, `visual-defect-reproduction-*.test.mjs`)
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

/** `<pkg>#typecheck`'s dry-run hash (nothing executes, nothing caches). */
function typecheckHash(pkg) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "typecheck", `--filter=${pkg}`, "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
  );
  const task = JSON.parse(stdout).tasks.find((t) => t.taskId === `${pkg}#typecheck`);
  if (!task) throw new Error(`dry-run has no task ${pkg}#typecheck`);
  return task.hash;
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
describe("app typecheck hashes see e2e/, root-level tests, and allowJs imports", () => {
  it.each([
    ["@mbe/gen", "apps/gen/e2e/auth.spec.ts"],
    ["@mbe/hospitality", "apps/hospitality/e2e/auth.spec.ts"],
    ["@mbe/hospitality", "apps/hospitality/vite.manualChunks.test.ts"],
    ["@mbe/hospitality", "scripts/venue-journey/report.mjs"],
    ["@mbe/rialto-web", "apps/rialto-web/e2e/theme.spec.ts"],
    ["@mbe/rialto-web", "apps/rialto-web/token-count.config.test.ts"],
    ["@mbe/rialto-web", "infrastructure/worker/csp.js"],
  ])("%s#typecheck responds to %s", { timeout: 120_000 }, (pkg, file) => {
    const before = withTurboProbeLock(() => typecheckHash(pkg));
    const mutated = withAppendedProbe(join(ROOT, file), () => typecheckHash(pkg));
    expect(mutated).not.toBe(before);
    expect(withTurboProbeLock(() => typecheckHash(pkg))).toBe(before);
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
      // Locked like the baseline above: these two bare reads could land inside
      // another worker's mutation window, and `turbo-lockfile-global-dependency`
      // mutates pnpm-lock.yaml, whose resolved dependencies are a GLOBAL hash
      // input, so its window moves THIS hash too.
      const before = withTurboProbeLock(() => buildHash("@mattbutlerengineering/rialto"));
      const mutated = withAppendedProbe(file, () => buildHash("@mattbutlerengineering/rialto"));
      expect(mutated).not.toBe(before);
      expect(withTurboProbeLock(() => buildHash("@mattbutlerengineering/rialto"))).toBe(before);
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
      const before = withTurboProbeLock(() => buildHash("@mbe/rialto-plugin"));
      const mutated = withAppendedProbe(file, () => buildHash("@mbe/rialto-plugin"));
      expect(mutated).not.toBe(before);
      expect(withTurboProbeLock(() => buildHash("@mbe/rialto-plugin"))).toBe(before);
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
 * A committed visual baseline is not an input to the app's own unit suite.
 *
 * The defect (#10009): root `turbo.json` declared no `inputs` for
 * `test:coverage`, so turbo hashed `$TURBO_DEFAULT$` -- every tracked file in
 * the package, `e2e/screenshots/*.png` among them. Measured on `main`, 50 of
 * the 591 commits in the 7 days to 2026-11-28 changed nothing but baseline
 * PNGs (21 hospitality, 19 marketing, 4 rialto-web, 2 rialto, 4 root-level),
 * and `ci.yml`'s `has_code` filter excludes `*.png`, so each of those skipped
 * the whole chain as a PR and then ran it in full on the push to `main`
 * (`EVENT_NAME != pull_request` forces `has_code=true`). The app's vitest run
 * cannot read a PNG, so every one of those legs re-executed a suite whose
 * result could not have changed.
 *
 * Why this is not a false-pass risk, checked per app rather than assumed: no
 * vitest file any of the three apps `include`s reads `e2e/screenshots/`.
 * `workflow-coverage.test.ts` lists `readdirSync(__dirname)` filtered to
 * `.spec.ts`, `noise-floor-coverage.test.ts` reads spec and CSS text, and
 * `journey-recorder.test.ts` drives a fake page in memory.
 *
 * Why `scripts/turbo.json` deliberately keeps them in `$TURBO_ROOT$/apps/**`:
 * `visual-baselines-match-ledger.test.mjs` runs
 * `git ls-files apps/<app>/e2e/screenshots` and fails on a baseline that
 * outlives its route (#10235). Its verdict depends on the SET of tracked PNG
 * names, so excluding them there would let a commit that adds an orphan
 * baseline replay a stale pass. Narrow the exclusion, never that guard.
 */
describe("app test:coverage hashes ignore committed visual baselines", () => {
  /** The three apps that commit Playwright baselines under `e2e/screenshots/`. */
  const APPS = [
    ["@mbe/hospitality", "apps/hospitality"],
    ["@mbe/marketing", "apps/marketing"],
    ["@mbe/rialto-web", "apps/rialto-web"],
  ];

  /** One dry-run returns all three apps' `test:coverage` hashes. */
  function appCoverageHashes() {
    const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
    delete env.TURBO_TOKEN;
    delete env.TURBO_TEAM;
    const stdout = execFileSync(
      TURBO_BIN,
      ["run", "test:coverage", ...APPS.map(([pkg]) => `--filter=${pkg}`), "--dry-run=json"],
      { cwd: ROOT, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 }
    );
    const { tasks } = JSON.parse(stdout);
    return Object.fromEntries(
      APPS.map(([pkg]) => {
        const task = tasks.find((t) => t.taskId === `${pkg}#test:coverage`);
        if (!task) throw new Error(`dry-run has no task ${pkg}#test:coverage`);
        return [pkg, task.hash];
      })
    );
  }

  /** Newest-first is irrelevant; any one tracked baseline proves the glob. */
  const aBaseline = (dir) => {
    const tracked = execFileSync("git", ["ls-files", `${dir}/e2e/screenshots`], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((p) => p.endsWith(".png"));
    if (tracked.length === 0) throw new Error(`${dir} commits no baseline PNGs`);
    return join(ROOT, tracked[0]);
  };

  const baseline = withTurboProbeLock(appCoverageHashes);

  it.each(APPS)(
    "%s: regenerating a baseline PNG leaves its hash unchanged",
    { timeout: 120_000 },
    (pkg, dir) => {
      const mutated = withAppendedProbe(aBaseline(dir), () => appCoverageHashes());
      expect(mutated[pkg]).toBe(baseline[pkg]);
    }
  );

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "apps/hospitality/src/test/setup.ts");
      const mutated = withAppendedProbe(target, () => appCoverageHashes());
      expect(mutated["@mbe/hospitality"]).not.toBe(baseline["@mbe/hospitality"]);
    }
  );
});

/**
 * `@mbe/users-service` has no vitest file that reads a `.md` file (verified by
 * `grep -rl '\.md' --include='*.test.ts' services/users/src`, empty): its
 * `CLAUDE.md`, `README.md`, `AGENTS.md`, `docs/reference.md`, `docs/RUNBOOK.md`
 * and `.claude/**` notes cannot change what the suite asserts. Root
 * `tasks.test.inputs` is bare `$TURBO_DEFAULT$` (minus `e2e/screenshots/**`,
 * which this service has none of), so a docs-only edit still replayed a full
 * `test`/`test:coverage` run with no code change (measured: dry-run hash moved
 * from a one-line append to `docs/reference.md`). `services/users/turbo.json`
 * narrows both tasks' inputs the same way `test:coverage` already excludes
 * `e2e/screenshots/**` for the apps above: a package-relative negation, not a
 * blanket content exclusion (the second test below pins that a real source
 * edit still reddens the cache).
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
  const baseline = withTurboProbeLock(usersTestHashes);

  it("a markdown-only edit leaves the hash unchanged", { timeout: 120_000 }, () => {
    const target = join(ROOT, "services/users/docs/reference.md");
    const mutated = withAppendedProbe(target, usersTestHashes);
    expect(mutated).toEqual(baseline);
  });

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "services/users/src/app.ts");
      const mutated = withAppendedProbe(target, usersTestHashes);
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
  const baseline = withTurboProbeLock(databaseTestHashes);

  it("a markdown-only edit leaves the hash unchanged", { timeout: 120_000 }, () => {
    const target = join(ROOT, "packages/database/CLAUDE.md");
    const mutated = withAppendedProbe(target, databaseTestHashes);
    expect(mutated).toEqual(baseline);
  });

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/database/src/index.ts");
      const mutated = withAppendedProbe(target, databaseTestHashes);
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
  const baseline = withTurboProbeLock(agentCoreTestHashes);

  it("a markdown-only edit leaves the hash unchanged (CLAUDE.md)", { timeout: 120_000 }, () => {
    const target = join(ROOT, "packages/agent-core/CLAUDE.md");
    const mutated = withAppendedProbe(target, agentCoreTestHashes);
    expect(mutated).toEqual(baseline);
  });

  it("a markdown-only edit leaves the hash unchanged (README.md)", { timeout: 120_000 }, () => {
    const target = join(ROOT, "packages/agent-core/README.md");
    const mutated = withAppendedProbe(target, agentCoreTestHashes);
    expect(mutated).toEqual(baseline);
  });

  it(
    "a real source change still moves the hash (the exclusion is not a blanket one)",
    { timeout: 120_000 },
    () => {
      const target = join(ROOT, "packages/agent-core/src/index.ts");
      const mutated = withAppendedProbe(target, agentCoreTestHashes);
      expect(mutated.test).not.toBe(baseline.test);
      expect(mutated.coverage).not.toBe(baseline.coverage);
    }
  );
});
