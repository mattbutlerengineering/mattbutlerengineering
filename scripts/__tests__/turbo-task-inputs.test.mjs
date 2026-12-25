import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { fingerprint } from "../lib/turbo-fingerprint.mjs";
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
const PLAYWRIGHT_CONFIG = join(ROOT, "apps/rialto-web/playwright.visual.config.ts");
const OWN_SOURCE = join(ROOT, "scripts/visual-tolerance.mjs");
const OWN_README = join(ROOT, "scripts/README.md");
// typecheck-covers-tests.test.mjs reads every package's tsconfig*.json.
const PACKAGE_TSCONFIG = join(ROOT, "packages/cancellation-policy/tsconfig.test.json");
const ROOT_TURBO_JSON = join(ROOT, "turbo.json");

/**
 * Paths that build/test tooling writes into while a concurrent `turbo run` is
 * executing (all gitignored, all hashed anyway when an explicit glob matches
 * them): turbo's own per-task logs, package installs, coverage/junit output,
 * build dist, Storybook builds, Prisma client generation, marketing prebuild
 * count output (`src/data/generated/`), Playwright artifacts.
 */
const RUNTIME_WRITTEN_PATH =
  /(^|\/)(\.turbo|node_modules|coverage|test-results|dist|playwright-report|storybook-static)\/|src\/(?:data\/)?generated\//;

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
let allTaskInputsCache;

function readAllTaskInputsSnapshot() {
  if (allTaskInputsCache) return allTaskInputsCache;
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "build", "size:check", "lint", "typecheck", "test", "test:coverage", "--dry-run=json"],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 256 * 1024 * 1024 }
  );
  const parsed = JSON.parse(stdout);
  if (parsed.tasks.length === 0) throw new Error("dry-run resolved no tasks");
  const byTaskId = Object.fromEntries(
    parsed.tasks.map((t) => [t.taskId, Object.keys(t.inputs ?? {})])
  );
  const hashesByTaskId = Object.fromEntries(parsed.tasks.map((t) => [t.taskId, fingerprint(t)]));
  allTaskInputsCache = {
    raw: parsed.tasks,
    tasks: parsed.tasks.map((t) => ({ taskId: t.taskId, inputs: Object.keys(t.inputs ?? {}) })),
    byTaskId,
    hashesByTaskId,
    globalFiles: Object.keys(parsed.globalCacheInputs?.files ?? {}),
  };
  return allTaskInputsCache;
}

function allTaskInputPaths() {
  return readAllTaskInputsSnapshot().tasks;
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
    return fingerprint(task);
  };
  return {
    test: hashOf("@mbe/scripts#test"),
    coverage: hashOf("@mbe/scripts#test:coverage"),
  };
}

/** Resolved input file list of `@mbe/scripts#test` from the shared unfiltered snapshot. */
function testTaskInputPaths() {
  const inputs = readAllTaskInputsSnapshot().byTaskId["@mbe/scripts#test"];
  if (!inputs) throw new Error("dry-run has no task @mbe/scripts#test");
  return inputs;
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

function appendProbe(target, fn) {
  const original = readFileSync(target);
  let result;
  let fnError;
  try {
    atomicWrite(
      target,
      Buffer.concat([
        original,
        // Root turbo.json is JSON.parsed by unlocked readers, so it only gets whitespace.
        Buffer.from(
          target === ROOT_TURBO_JSON
            ? "\n"
            : `\n// turbo-input-hash-probe ${process.pid}-${Date.now()}\n`
        ),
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
export function probeAgainstBaseline(target, fn) {
  return withTurboProbeLock(() => ({
    baseline: fn(),
    mutated: appendProbe(target, fn),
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
      const comment = target.endsWith(".md")
        ? `\n<!-- turbo-input-hash-probe ${process.pid}-${Date.now()} -->\n`
        : target.endsWith(".json")
          ? "\n"
          : `\n// turbo-input-hash-probe ${process.pid}-${Date.now()}\n`;
      atomicWrite(target, Buffer.concat([original, Buffer.from(comment)]));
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
function allBuildAndTestTaskHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "build", "lint", "typecheck", "test", "test:coverage", "--dry-run=json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      env,
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return Object.fromEntries(tasks.map((task) => [task.taskId, fingerprint(task)]));
}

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
  return Object.fromEntries(tasks.map((task) => [task.taskId, fingerprint(task)]));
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
/**
 * Dependency-independent batches for the real-source and read-doc mutation
 * probes across the 12 packages in `UNREAD_DOCS`.
 *
 * No two packages inside the same batch depend on each other in the workspace
 * graph (verified against each package's `package.json`), so mutating every
 * file in a batch simultaneously and reading one unfiltered `allTestTaskHashes`
 * proves each package's own file moved its `#test` and `#test:coverage` hashes
 * without cross-package confounding — cutting 35 filtered dry-runs across 17
 * locks down to 8 unfiltered dry-runs under ONE lock.
 */
const PACKAGE_SOURCE_BATCHES = {
  leafSources: [
    ["@mbe/users-service", "services/users/src/app.ts"],
    ["@mbe/agent-service", "services/agent/src/index.ts"],
    ["@mbe/reservations-service", "services/reservations/src/index.ts"],
    ["@mbe/marketing", "apps/marketing/src/App.tsx"],
    ["@mbe/hospitality", "apps/hospitality/src/sse-events-docs.test.ts"],
    ["@mbe/rialto-web", "apps/rialto-web/src/ThemeContext.tsx"],
    ["@mbe/gen", "apps/gen/src/App.tsx"],
  ],
  leafReadDocs: [
    ["@mbe/reservations-service", "services/reservations/CLAUDE.md"],
    ["@mbe/hospitality", "apps/hospitality/docs/ARCHITECTURE.md"],
    ["@mbe/gen", "apps/gen/docs/template-coverage-audit.md"],
  ],
  midSources: [
    ["@mbe/agent-core", "packages/agent-core/src/index.ts"],
    ["@mbe/service-bootstrap", "packages/service-bootstrap/src/index.ts"],
    ["@mattbutlerengineering/rialto", "packages/rialto/src/components/index.ts"],
  ],
  baseSources: [
    ["@mbe/database", "packages/database/src/index.ts"],
    ["@mbe/types", "packages/types/src/index.ts"],
  ],
};

const UNREAD_SPEC = join(ROOT, "apps/hospitality/e2e/rehearsal.spec.ts");
const HOSPITALITY_E2E_CHECK = "scripts/check-hospitality-e2e-specs.mjs";

const CONFIG_COVERAGE_PROBE = join(ROOT, "packages/config/coverage/turbo-input-probe.css");
// Stands in for @mbe/config's own coverage-final.json, written by a
// concurrent `test:coverage` task into this same directory on CI's "rest"
// leg (ci.yml runs `turbo test:coverage` over several packages' tasks in
// one invocation). Teardown must survive it (#10750 follow-up).
const CONFIG_COVERAGE_SIBLING = join(ROOT, "packages/config/coverage/sibling-coverage-output.json");
const MARKETING_GENERATED_PROBE = join(
  ROOT,
  `apps/marketing/src/data/generated/turbo-input-probe-${process.pid}.json`
);
const MARKETING_WATCHED_TASKS = [
  "@mbe/marketing#build",
  "@mbe/marketing#size:check",
  "@mbe/marketing#lint",
  "@mbe/marketing#typecheck",
  "@mbe/scripts#test",
  "@mbe/scripts#test:coverage",
];

function marketingAndScriptsDryRun() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    [
      "run",
      "build",
      "size:check",
      "lint",
      "typecheck",
      "test",
      "test:coverage",
      "--filter=@mbe/marketing",
      "--filter=@mbe/scripts",
      "--dry-run=json",
    ],
    { cwd: ROOT, encoding: "utf8", env, maxBuffer: 128 * 1024 * 1024 }
  );
  const parsed = JSON.parse(stdout);
  const tasks = Object.fromEntries(
    parsed.tasks
      .filter((t) => MARKETING_WATCHED_TASKS.includes(t.taskId))
      .map((t) => [t.taskId, { hash: fingerprint(t), inputs: Object.keys(t.inputs ?? {}) }])
  );
  return {
    tasks,
    globalFiles: Object.keys(parsed.globalCacheInputs?.files ?? {}),
  };
}

/**
 * Single-lock snapshot covering unread-doc exclusions, the hospitality
 * Playwright spec exclusion, all 12 real-source probes, all 3 read-doc probes,
 * the 4 `@mbe/scripts` probes, the rialto/rialto-plugin build probes, the
 * app-typecheck probes, and the gitignored runtime-output exclusion probes,
 * plus one shared baseline (also seeding `allTaskInputsCache`) and one final
 * A/B/A restore read.
 */
function readPackageTestProbeSnapshot() {
  const unreadDocTargets = [
    ...Object.values(UNREAD_DOCS)
      .flat()
      .map((relative) => join(ROOT, relative)),
    UNREAD_SPEC,
  ];
  const batchTargets = (entries) => entries.map(([, relative]) => join(ROOT, relative));

  return withTurboProbeLock(() => {
    // Capture a fresh baseline inside the lock (so no concurrent probe can
    // interleave — #12229) and populate `allTaskInputsCache` in the same call.
    allTaskInputsCache = undefined;
    const fullBaseline = readAllTaskInputsSnapshot().hashesByTaskId;
    const baseline = Object.fromEntries(
      Object.entries(fullBaseline).filter(
        ([id]) => id.endsWith("#test") || id.endsWith("#test:coverage")
      )
    );
    const unreadDocs = appendProbes(unreadDocTargets, allTestTaskHashes);
    // `@mbe/rialto-plugin` is a leaf package independent of the 7 leaf apps/services,
    // so probing its build generator in this same batch saves a dedicated dry-run.
    const leafSourcesFull = appendProbes(
      [...batchTargets(PACKAGE_SOURCE_BATCHES.leafSources), RIALTO_PLUGIN_GENERATOR],
      allBuildAndTestTaskHashes
    );
    const leafSources = leafSourcesFull;
    const leafReadDocs = appendProbes(
      batchTargets(PACKAGE_SOURCE_BATCHES.leafReadDocs),
      allTestTaskHashes
    );
    const midSources = appendProbes(
      batchTargets(PACKAGE_SOURCE_BATCHES.midSources),
      allTestTaskHashes
    );
    const baseSources = appendProbes(
      batchTargets(PACKAGE_SOURCE_BATCHES.baseSources),
      allTestTaskHashes
    );
    const scripts = {
      baseline: {
        test: baseline["@mbe/scripts#test"],
        coverage: baseline["@mbe/scripts#test:coverage"],
      },
      playwrightConfig: appendProbe(PLAYWRIGHT_CONFIG, taskHashes),
      packageTsconfig: appendProbe(PACKAGE_TSCONFIG, taskHashes),
      ownSource: appendProbe(OWN_SOURCE, taskHashes),
      ownReadme: appendProbe(OWN_README, taskHashes),
      rootTurboJson: appendProbe(ROOT_TURBO_JSON, taskHashes),
    };
    const buildBaseline = {
      "@mattbutlerengineering/rialto": fullBaseline["@mattbutlerengineering/rialto#build"],
      "@mbe/rialto-plugin": fullBaseline["@mbe/rialto-plugin#build"],
    };
    const readBuilds = () => buildHashes(BUILD_PROBE_PACKAGES);
    const rialtoMutated = appendProbe(RIALTO_GENERATOR, readBuilds);
    const pluginMutated = {
      "@mattbutlerengineering/rialto": leafSourcesFull["@mattbutlerengineering/rialto#build"],
      "@mbe/rialto-plugin": leafSourcesFull["@mbe/rialto-plugin#build"],
    };

    // Plant both gitignored runtime-output probes (`packages/config/coverage/` and
    // `apps/marketing/src/data/generated/`) together against the shared `fullBaseline`:
    // both assert zero hash movement and zero resolved paths, so any leak fails loudly.
    mkdirSync(dirname(CONFIG_COVERAGE_PROBE), { recursive: true });
    writeFileSync(CONFIG_COVERAGE_PROBE, "body{color:red}");
    writeFileSync(CONFIG_COVERAGE_SIBLING, "{}");
    mkdirSync(dirname(MARKETING_GENERATED_PROBE), { recursive: true });
    writeFileSync(MARKETING_GENERATED_PROBE, '{"rialtoComponents":238}\n');
    let runtimeOutputProbe;
    try {
      runtimeOutputProbe = marketingAndScriptsDryRun();
    } finally {
      rmSync(CONFIG_COVERAGE_PROBE, { force: true });
      rmSync(MARKETING_GENERATED_PROBE, { force: true });
    }
    const configCoverageSiblingSurvived = existsSync(CONFIG_COVERAGE_SIBLING);
    rmSync(CONFIG_COVERAGE_SIBLING, { force: true });

    // Group typecheck probes by index within each independent leaf app so each
    // round mutates <=1 file per app, sharing fullBaseline and restoredFull under
    // this single lock (saves 2 extra turbo --dry-run spawns and a second lock).
    const typecheckByPkg = new Map();
    for (const [pkg, file] of TYPECHECK_PROBES) {
      if (!typecheckByPkg.has(pkg)) typecheckByPkg.set(pkg, []);
      typecheckByPkg.get(pkg).push(file);
    }
    const maxTypecheckRounds = Math.max(...[...typecheckByPkg.values()].map((list) => list.length));
    const typecheckMutated = new Map();
    for (let round = 0; round < maxTypecheckRounds; round += 1) {
      const roundFiles = [];
      for (const list of typecheckByPkg.values()) {
        if (round < list.length) roundFiles.push(list[round]);
      }
      const hashes = appendProbes(
        roundFiles.map((file) => join(ROOT, file)),
        allTypecheckHashes
      );
      for (const file of roundFiles) typecheckMutated.set(file, hashes);
    }

    // Dependency-independent lint + typecheck regression probes (ADR-077 rule 8 / #13725):
    // mutate at most one file per package per round so one dry-run answers both packages.
    const lintTypecheckMutated = new Map();
    for (const round of LINT_TYPECHECK_PROBE_ROUNDS) {
      const roundFiles = round.map(([, file]) => file);
      const hashes = appendProbes(
        roundFiles.map((file) => join(ROOT, file)),
        () => lintAndTypecheckHashes(["@mbe/agent-service", "@mbe/marketing"])
      );
      for (const file of roundFiles) lintTypecheckMutated.set(file, hashes);
    }

    const restoredFull = allBuildAndTestTaskHashes();
    const restored = Object.fromEntries(
      Object.entries(restoredFull).filter(
        ([id]) => id.endsWith("#test") || id.endsWith("#test:coverage")
      )
    );
    scripts.restored = {
      test: restored["@mbe/scripts#test"],
      coverage: restored["@mbe/scripts#test:coverage"],
    };
    const builds = {
      baseline: buildBaseline,
      rialtoMutated,
      pluginMutated,
      restored: {
        "@mattbutlerengineering/rialto": restoredFull["@mattbutlerengineering/rialto#build"],
        "@mbe/rialto-plugin": restoredFull["@mbe/rialto-plugin#build"],
      },
    };
    const typecheck = {
      baseline: fullBaseline,
      mutated: typecheckMutated,
      restored: restoredFull,
    };
    const lintAndTypecheck = {
      baseline: fullBaseline,
      mutated: lintTypecheckMutated,
      restored: restoredFull,
    };
    return {
      baseline,
      fullBaseline,
      unreadDocs,
      unreadHospitalitySpec: unreadDocs,
      batches: { leafSources, leafReadDocs, midSources, baseSources },
      scripts,
      builds,
      typecheck,
      lintAndTypecheck,
      runtimeOutputs: {
        tasks: runtimeOutputProbe.tasks,
        globalFiles: runtimeOutputProbe.globalFiles,
        configCoverageSiblingSurvived,
      },
      restored,
    };
  });
}

let packageTestProbeSnapshot;
function packageTestProbes() {
  packageTestProbeSnapshot ??= readPackageTestProbeSnapshot();
  return packageTestProbeSnapshot;
}

/** Assert `pkg`'s own two task hashes are byte-identical across the unread-docs probe. */
function expectUnreadDocsIgnored(pkg) {
  const { baseline, unreadDocs } = packageTestProbes();
  for (const taskId of [`${pkg}#test`, `${pkg}#test:coverage`]) {
    if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
    expect({ [taskId]: unreadDocs[taskId] }).toEqual({ [taskId]: baseline[taskId] });
  }
}

/** Assert `pkg`'s own two task hashes moved in `batchName` and restored cleanly. */
function expectPackageProbeMoved(pkg, batchName) {
  const { baseline, batches, restored } = packageTestProbes();
  const mutated = batches[batchName];
  for (const taskId of [`${pkg}#test`, `${pkg}#test:coverage`]) {
    if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
    expect(mutated[taskId], `${taskId} did not move in ${batchName}`).not.toBe(baseline[taskId]);
    expect(restored[taskId], `${taskId} did not restore after ${batchName}`).toBe(baseline[taskId]);
  }
}

describe("one batched probe answers every unread-doc exclusion", () => {
  it(
    "no package's unread-doc edit moves any other package's test hash",
    { timeout: 180_000 },
    () => {
      const { baseline, unreadDocs } = packageTestProbes();
      const moved = Object.keys(baseline).filter((id) => baseline[id] !== unreadDocs[id]);
      expect(moved.sort()).toEqual(["@mbe/scripts#test", "@mbe/scripts#test:coverage"]);
    }
  );
});

/**
 * Hospitality's vitest suite must not re-run because a Playwright spec changed.
 *
 * Measured 2026-12-18 (mbe-dev-speed, #10180): `@mbe/hospitality#test:coverage`
 * resolved 1,843 inputs, 91 of them `e2e/*.spec.ts`, because root
 * `turbo.json` gives `test`/`test:coverage` a bare `$TURBO_DEFAULT$`.
 */
describe("a Playwright spec edit does not invalidate hospitality's vitest suite", () => {
  it("leaves both hospitality test hashes byte-identical", { timeout: 180_000 }, () => {
    const { baseline, unreadHospitalitySpec, restored } = packageTestProbes();
    for (const taskId of ["@mbe/hospitality#test", "@mbe/hospitality#test:coverage"]) {
      if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
      expect(unreadHospitalitySpec[taskId]).toBe(baseline[taskId]);
      expect(restored[taskId]).toBe(baseline[taskId]);
    }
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

function scriptsProbes() {
  return packageTestProbes().scripts;
}

describe("@mbe/scripts turbo task hashes see the suite's real inputs", () => {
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
      // No exceptions: generated Prisma clients and `size:check`'s `dist/` are
      // hashed after the writing dependency finishes (ADR-078), never eagerly.
      expect(offenders).toEqual([]);
    }
  );

  it(
    "test:coverage and test respond to apps/rialto-web/playwright.config.ts",
    { timeout: 120_000 },
    () => {
      const { baseline, playwrightConfig, restored } = scriptsProbes();
      expect(playwrightConfig.coverage).not.toBe(baseline.coverage);
      expect(playwrightConfig.test).not.toBe(baseline.test);
      // A/B/A: after the byte-checked restore the hash must return to baseline,
      // proving the difference above came from the probe, not ambient churn.
      expect(restored).toEqual(baseline);
    }
  );

  it(
    "test and test:coverage respond to a package tsconfig (typecheck-covers-tests reads them)",
    { timeout: 120_000 },
    () => {
      const { baseline, packageTsconfig, restored } = scriptsProbes();
      expect(packageTsconfig.test).not.toBe(baseline.test);
      expect(packageTsconfig.coverage).not.toBe(baseline.coverage);
      expect(restored).toEqual(baseline);
    }
  );

  it(
    "test and test:coverage respond to root turbo.json (turbo-marketing-build-inputs reads it)",
    { timeout: 120_000 },
    () => {
      const { baseline, rootTurboJson, restored } = scriptsProbes();
      expect(rootTurboJson.test).not.toBe(baseline.test);
      expect(rootTurboJson.coverage).not.toBe(baseline.coverage);
      expect(restored).toEqual(baseline);
    }
  );

  it("test and test:coverage respond to the package's own sources", { timeout: 120_000 }, () => {
    const { baseline, ownSource, restored } = scriptsProbes();
    expect(ownSource.test).not.toBe(baseline.test);
    expect(ownSource.coverage).not.toBe(baseline.coverage);
    expect(restored).toEqual(baseline);
  });

  /**
   * `scripts/README.md` is the only `.md` file directly under `scripts/`
   * (`find scripts -maxdepth 2 -iname '*.md'`), and no test or check script in
   * this package ever reads it. Fix: package-relative `!README.md` negation.
   */
  it(
    "test and test:coverage ignore scripts/README.md (unread by the suite)",
    { timeout: 120_000 },
    () => {
      const { baseline, ownReadme, restored } = scriptsProbes();
      expect(ownReadme.test).toBe(baseline.test);
      expect(ownReadme.coverage).toBe(baseline.coverage);
      expect(restored).toEqual(baseline);
    }
  );
});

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
  it("resolves no runtime-written packages/config paths into the global hash, without deleting a concurrent writer's output", () => {
    const { runtimeOutputs } = packageTestProbes();
    const offenders = runtimeOutputs.globalFiles.filter(
      (p) => p.startsWith("packages/config/") && RUNTIME_WRITTEN_PATH.test(p)
    );
    expect(offenders).toEqual([]);
    // The teardown must remove only the file the probe planted, never
    // the shared `coverage/` directory `@mbe/config`'s own task writes into.
    expect(runtimeOutputs.configCoverageSiblingSurvived).toBe(true);
  });

  it("scopes packages/config out of globalFiles and into consuming task inputs (ADR-077)", () => {
    const snap = readAllTaskInputsSnapshot();
    expect(snap.globalFiles.filter((p) => p.startsWith("packages/config/"))).toEqual([]);
    expect(snap.byTaskId["@mbe/types#lint"]).toContain("../config/eslint/base.js");
    expect(snap.byTaskId["@mbe/types#build"]).toContain("../config/typescript/base.json");
    expect(snap.byTaskId["@mbe/types#typecheck"]).toContain("../config/typescript/base.json");
    expect(snap.byTaskId["@mbe/types#test"]).toContain("../config/vitest/base.js");
    expect(snap.byTaskId["@mbe/types#test:coverage"]).toContain("../config/vitest/base.js");
  });
});

/**
 * EVERY `#typecheck` task hash in the workspace, from one unfiltered dry-run.
 *
 * turbo reports every task's hash whether or not a `--filter` names it, which
 * is what lets one read answer all three app packages the probes below assert
 * on.
 */
function allTypecheckHashes() {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  // Never let the probe talk to a remote cache, even if CI has one configured.
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    [
      "run",
      "typecheck",
      "--filter=@mbe/gen",
      "--filter=@mbe/hospitality",
      "--filter=@mbe/rialto-web",
      "--dry-run=json",
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      env,
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return Object.fromEntries(tasks.map((task) => [task.taskId, fingerprint(task)]));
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
 * ADR-077 rule 8 / #13725: live hash-mutation probes for `lint` and `typecheck`
 * covering files the old narrow allowlists missed (`evals/**`,
 * `eslint-suppressions.json`, `pwa/**`, `vite.config.ts`). Grouped into rounds
 * with <=1 file per independent leaf package so each round takes one dry-run.
 */
const LINT_TYPECHECK_PROBE_ROUNDS = [
  [
    ["@mbe/agent-service", "services/agent/evals/chat/score.ts", ["lint", "typecheck"]],
    ["@mbe/marketing", "apps/marketing/pwa/workbox-options.ts", ["lint", "typecheck"]],
  ],
  [
    ["@mbe/agent-service", "services/agent/eslint-suppressions.json", ["lint"]],
    ["@mbe/marketing", "apps/marketing/vite.config.ts", ["lint", "typecheck"]],
  ],
];

const LINT_TYPECHECK_PROBES = LINT_TYPECHECK_PROBE_ROUNDS.flat().flatMap(([pkg, file, tasks]) =>
  tasks.map((task) => [pkg, task, file])
);

function lintAndTypecheckHashes(pkgs) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "lint", "typecheck", ...pkgs.map((pkg) => `--filter=${pkg}`), "--dry-run=json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      env,
      maxBuffer: 128 * 1024 * 1024,
    }
  );
  const { tasks } = JSON.parse(stdout);
  if (tasks.length === 0) throw new Error("dry-run resolved no tasks");
  return Object.fromEntries(tasks.map((task) => [task.taskId, fingerprint(task)]));
}

/** Shared with `packageTestProbes()` so baseline and restore dry-runs are not repeated. */
function typecheckProbes() {
  return packageTestProbes().typecheck;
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

describe("lint and typecheck hashes see evals/, eslint-suppressions.json, pwa/, and vite.config.ts (ADR-077 rule 8)", () => {
  it.each(LINT_TYPECHECK_PROBES)(
    "%s#%s responds to %s",
    { timeout: 300_000 },
    (pkg, task, file) => {
      const { baseline, mutated, restored } = packageTestProbes().lintAndTypecheck;
      const taskId = `${pkg}#${task}`;
      if (!(taskId in baseline)) throw new Error(`dry-run has no task ${taskId}`);
      expect(mutated.get(file)[taskId], `${taskId} did not move on ${file}`).not.toBe(
        baseline[taskId]
      );
      expect(restored[taskId], `${taskId} did not restore after ${file}`).toBe(baseline[taskId]);
    }
  );
});

/** `<pkg>#build` dry-run hashes for one or more packages (nothing executes, nothing caches). */
function buildHashes(pkgs) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
  delete env.TURBO_TOKEN;
  delete env.TURBO_TEAM;
  const stdout = execFileSync(
    TURBO_BIN,
    ["run", "build", ...pkgs.map((pkg) => `--filter=${pkg}`), "--dry-run=json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      env,
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  const { tasks } = JSON.parse(stdout);
  return Object.fromEntries(
    pkgs.map((pkg) => {
      const task = tasks.find((t) => t.taskId === `${pkg}#build`);
      if (!task) throw new Error(`dry-run has no task ${pkg}#build`);
      return [pkg, fingerprint(task)];
    })
  );
}

const BUILD_PROBE_PACKAGES = ["@mattbutlerengineering/rialto", "@mbe/rialto-plugin"];
const RIALTO_GENERATOR = join(ROOT, "packages/rialto/scripts/generate-all.ts");
const RIALTO_PLUGIN_GENERATOR = join(ROOT, "packages/rialto-plugin/scripts/generate-reference.ts");

/**
 * Single-lock snapshot covering both build-generator probes against one shared
 * baseline and one A/B/A restore read (4 filtered dry-runs under 1 lock instead
 * of 6 under 2 locks). The two files are probed separately because
 * `@mbe/rialto-plugin` depends on `@mattbutlerengineering/rialto`.
 */
function buildProbes() {
  return packageTestProbes().builds;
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
      const { baseline, rialtoMutated, restored } = buildProbes();
      const pkg = "@mattbutlerengineering/rialto";
      expect(rialtoMutated[pkg]).not.toBe(baseline[pkg]);
      expect(restored[pkg]).toBe(baseline[pkg]);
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
      const { baseline, pluginMutated, restored } = buildProbes();
      const pkg = "@mbe/rialto-plugin";
      expect(pluginMutated[pkg]).not.toBe(baseline[pkg]);
      expect(restored[pkg]).toBe(baseline[pkg]);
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
    .filter((f) => f && f !== "turbo.json" && existsSync(join(ROOT, f)))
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
 * Per-package unread-doc, read-doc, and real-source hash coverage for the 12
 * packages in `UNREAD_DOCS`. All 12 packages share the single-lock anti-chain
 * snapshot (`readPackageTestProbeSnapshot`) above instead of running 30
 * separate filtered `turbo --dry-run=json` spawns.
 */
const PACKAGE_DOC_AND_SOURCE_SPECS = [
  {
    pkg: "@mbe/users-service",
    unreadLabel: "docs/reference.md",
    sourceBatch: "leafSources",
  },
  {
    pkg: "@mbe/database",
    unreadLabel: "CLAUDE.md",
    sourceBatch: "baseSources",
  },
  {
    pkg: "@mbe/agent-core",
    unreadLabel: "CLAUDE.md, README.md",
    sourceBatch: "midSources",
  },
  {
    pkg: "@mbe/agent-service",
    unreadLabel: "CLAUDE.md, README.md",
    sourceBatch: "leafSources",
  },
  {
    pkg: "@mbe/reservations-service",
    unreadLabel: "README.md, docs/reference.md",
    sourceBatch: "leafSources",
    readDocLabel: "CLAUDE.md (rls-force-coverage.test.ts reads it)",
  },
  {
    pkg: "@mbe/marketing",
    unreadLabel: "CLAUDE.md, docs/reference.md",
    sourceBatch: "leafSources",
  },
  {
    pkg: "@mbe/hospitality",
    unreadLabel: "README.md, docs/reference.md",
    sourceBatch: "leafSources",
    readDocLabel: "docs/ARCHITECTURE.md (sse-events-docs.test.ts reads it)",
  },
  {
    pkg: "@mbe/rialto-web",
    unreadLabel: "CLAUDE.md, README.md",
    sourceBatch: "leafSources",
  },
  {
    pkg: "@mbe/gen",
    unreadLabel: "README.md, CLAUDE.md",
    sourceBatch: "leafSources",
    readDocLabel: "docs/template-coverage-audit.md (TemplateGallery.coverage.test.tsx reads it)",
  },
  {
    pkg: "@mattbutlerengineering/rialto",
    unreadLabel: "CLAUDE.md, specs/badge.spec.md",
    sourceBatch: "midSources",
  },
  {
    pkg: "@mbe/types",
    unreadLabel: "CLAUDE.md, README.md",
    sourceBatch: "baseSources",
  },
  {
    pkg: "@mbe/service-bootstrap",
    unreadLabel: "CLAUDE.md, docs/reference.md",
    sourceBatch: "midSources",
  },
];

describe.each(PACKAGE_DOC_AND_SOURCE_SPECS)(
  "$pkg test/test:coverage hashes ignore unread docs",
  ({ pkg, unreadLabel, sourceBatch, readDocLabel }) => {
    it(
      `markdown-only edits to its unread docs leave the hash unchanged (${unreadLabel})`,
      { timeout: 120_000 },
      () => {
        expectUnreadDocsIgnored(pkg);
      }
    );

    if (readDocLabel) {
      it(`an edit to ${readDocLabel} still moves the hash`, { timeout: 120_000 }, () => {
        expectPackageProbeMoved(pkg, "leafReadDocs");
      });
    }

    it(
      "a real source change still moves the hash (the exclusion is not a blanket one)",
      { timeout: 120_000 },
      () => {
        expectPackageProbeMoved(pkg, sourceBatch);
      }
    );
  }
);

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
function mdInputPaths(taskId) {
  const inputs = readAllTaskInputsSnapshot().byTaskId[taskId];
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

/**
 * `apps/marketing`'s `build` script runs `write-rialto-component-count.mjs`,
 * writing the gitignored `apps/marketing/src/data/generated/rialto-component-count.json`.
 * Because root `turbo.json`'s `build`/`lint`/`typecheck` and `scripts/turbo.json`'s
 * `test`/`test:coverage` use explicit globs (`src/**`, `$TURBO_ROOT$/apps/**`)
 * that do not respect `.gitignore`, creating that file during `pnpm build`
 * rotated `@mbe/marketing#build` (causing `pnpm size:check` 60s later in CI's
 * Build job to cache-miss and rebuild marketing from scratch for ~18s while all
 * 26 sibling builds hit), plus `@mbe/marketing#{lint,typecheck,size:check}` and
 * `@mbe/scripts#{test,test:coverage}`.
 */
describe("@mbe/marketing build-generated src/data/generated files do not poison task hashes", () => {
  it(
    "keeps marketing and scripts task hashes identical when src/data/generated/* is created",
    { timeout: 120_000 },
    () => {
      const { fullBaseline, runtimeOutputs } = packageTestProbes();
      const after = runtimeOutputs.tasks;

      for (const taskId of MARKETING_WATCHED_TASKS) {
        expect(after[taskId]?.hash, `${taskId} hash rotated on src/data/generated write`).toBe(
          fullBaseline[taskId]
        );
        // repo-stats.json is a deliberate build input (#13843), present if collected locally.
        const offenders = (after[taskId]?.inputs ?? []).filter(
          (p) => p.includes("src/data/generated/") && !p.endsWith("/repo-stats.json")
        );
        expect(offenders, `${taskId} hashed src/data/generated/*`).toEqual([]);
      }
    }
  );
});

const RIALTO = "@mattbutlerengineering/rialto";
const RIALTO_BUILD = `${RIALTO}#build`;
const RIALTO_IMPL = "packages/rialto/src/components/Accordion/Accordion.tsx";
const TYPES_SOURCE = "packages/types/src/index.ts";

function manifests() {
  const listed = execFileSync("git", ["ls-files", "*/package.json"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return listed
    .split("\n")
    .filter(Boolean)
    .map((file) => JSON.parse(readFileSync(join(ROOT, file), "utf8")));
}

/** Workspace packages whose dependency closure reaches rialto. */
function rialtoConsumers() {
  const deps = new Map(
    manifests().map((m) => [m.name, Object.keys({ ...m.dependencies, ...m.devDependencies })])
  );
  const reaches = (name, seen = new Set()) =>
    (deps.get(name) ?? []).some((dep) => {
      if (dep === RIALTO) return true;
      if (seen.has(dep)) return false;
      seen.add(dep);
      return reaches(dep, seen);
    });
  return [...deps.keys()].filter((name) => name !== RIALTO && reaches(name));
}

/**
 * `--dry-run=json` drops structured inputs from `resolvedTaskDefinition`, so the
 * globs come from the owning config; `hash: null` is the behavioural half.
 */
function deferredGlobs(task, from) {
  const own = join(ROOT, task.directory, "turbo.json");
  const root = JSON.parse(readFileSync(join(ROOT, "turbo.json"), "utf8")).tasks;
  const pkg = existsSync(own) ? JSON.parse(readFileSync(own, "utf8")).tasks : {};
  const inputs = pkg[task.task]?.inputs ?? root[task.task]?.inputs ?? [];
  return inputs.filter((i) => i.mode && i.from.includes(from)).flatMap((i) => i.globs);
}

describe("static checks run beside upstream builds, not behind them (ADR-078)", () => {
  const task = (taskId) => {
    const found = readAllTaskInputsSnapshot().raw.find((t) => t.taskId === taskId);
    if (!found) throw new Error(`dry-run has no task ${taskId}`);
    return found;
  };
  const staticChecks = () =>
    readAllTaskInputsSnapshot().raw.filter(
      (t) => ["lint", "typecheck"].includes(t.task) && t.command !== "<NONEXISTENT>"
    );

  it("lint and typecheck wait on no upstream build except rialto's", { timeout: 180_000 }, () => {
    const offenders = staticChecks().flatMap((t) =>
      t.dependencies
        .filter((d) => d.endsWith("#build") && d !== RIALTO_BUILD)
        .map((d) => `${t.taskId} -> ${d}`)
    );
    expect(offenders).toEqual([]);
    for (const t of staticChecks()) expect(t.dependencies).toContain(`${t.package}#transit`);
  });

  // Lint is type-aware too (`projectService` in packages/config/eslint/base.js),
  // so it reads the same declarations typecheck does.
  it(
    "every rialto consumer lints and typechecks against its built declarations",
    {
      timeout: 180_000,
    },
    () => {
      const consumers = rialtoConsumers();
      const checked = staticChecks().filter((t) => consumers.includes(t.package));
      expect(checked.filter((t) => t.task === "typecheck").length).toBeGreaterThanOrEqual(7);
      expect(checked.filter((t) => t.task === "lint").length).toBeGreaterThanOrEqual(6);
      for (const t of checked) {
        expect(t.dependencies, t.taskId).toContain(RIALTO_BUILD);
        expect(deferredGlobs(t, RIALTO_BUILD), t.taskId).toContain("dist/**/*.d.ts");
        expect(t.hash, t.taskId).toBeNull();
      }
      for (const kind of ["lint", "typecheck"]) {
        expect(deferredGlobs(task(`@mbe/rialto-web#${kind}`), RIALTO_BUILD), kind).toContain(
          "dist/manifest.json"
        );
        for (const service of ["agent-service", "reservations-service", "users-service"]) {
          expect(task(`@mbe/route-contract#${kind}`).dependencies, kind).toContain(
            `@mbe/${service}#db:generate`
          );
        }
      }
    }
  );

  it(
    "Prisma services and size:check hash written files after the writer",
    { timeout: 180_000 },
    () => {
      for (const dir of discoverPrismaServices()) {
        const manifest = join(ROOT, "services", dir, "package.json");
        const { name } = JSON.parse(readFileSync(manifest, "utf8"));
        for (const kind of ["build", "lint", "typecheck"]) {
          const t = task(`${name}#${kind}`);
          expect(deferredGlobs(t, "db:generate"), t.taskId).toContain("src/generated/**");
          expect(t.hash, t.taskId).toBeNull();
        }
      }
      expect(deferredGlobs(task(`${RIALTO}#size:check`), "build")).toContain("dist/**");
    }
  );

  it(
    "an upstream source edit moves downstream keys; a rialto implementation edit does not",
    { timeout: 300_000 },
    () => {
      const transitHashes = () => {
        const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1" };
        delete env.TURBO_TOKEN;
        delete env.TURBO_TEAM;
        const stdout = execFileSync(TURBO_BIN, ["run", "lint", "typecheck", "--dry-run=json"], {
          cwd: ROOT,
          encoding: "utf8",
          env,
          maxBuffer: 256 * 1024 * 1024,
        });
        return Object.fromEntries(JSON.parse(stdout).tasks.map((t) => [t.taskId, fingerprint(t)]));
      };
      const types = probeAgainstBaseline(join(ROOT, TYPES_SOURCE), transitHashes);
      for (const id of ["@mbe/types#transit", "@mbe/api-client#transit", "@mbe/api-client#lint"]) {
        expect(types.mutated[id], id).not.toBe(types.baseline[id]);
      }
      const impl = probeAgainstBaseline(join(ROOT, RIALTO_IMPL), transitHashes);
      for (const id of [`${RIALTO}#transit`, "@mbe/hospitality#transit", "@mbe/hospitality#lint"]) {
        expect(impl.mutated[id], id).toBe(impl.baseline[id]);
      }
      expect(impl.mutated[`${RIALTO}#typecheck`]).not.toBe(impl.baseline[`${RIALTO}#typecheck`]);
    }
  );

  it("dev builds upstream packages first", () => {
    const { tasks } = JSON.parse(readFileSync(join(ROOT, "turbo.json"), "utf8"));
    expect(tasks.dev.dependsOn).toEqual(["^build"]);
  });
});
