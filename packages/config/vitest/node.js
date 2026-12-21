import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { configDefaults } from "vitest/config";
import { buildVitestPreset } from "#vitest-base";

const IGNORED_DIRS = new Set(["node_modules", "dist", "coverage", ".turbo", "generated"]);

const MOCK_OR_STUB_RE = /\bvi\.(?:mock|doMock|unmock|resetModules|stubGlobal|stubEnv|hoisted)\b/;
const PROCESS_ENV_RE = /\bprocess\.env\b/;
const PROCESS_STATE_RE = /\bprocess\.(?:chdir|cwd|exitCode)\b/;
const GLOBAL_OBJECT_RE = /\b(?:globalThis|global)\b/;
const USE_FAKE_TIMERS_RE = /\bvi\.useFakeTimers\(/;
const USE_REAL_TIMERS_RE = /\bvi\.useRealTimers\(/;
const SPY_ON_RE = /\bvi\.spyOn\(/;
const RESTORE_SPY_RE = /\b(?:mockRestore|restoreAllMocks)\b/;

/**
 * Returns true when a test file cannot safely share a Vitest worker
 * (`isolate: false`) across files: module mocks, env/global references,
 * unrestored fake timers or spies, process-wide state, or integration suites.
 *
 * @param {string} source
 * @param {string} [relPath]
 * @returns {boolean}
 */
export function requiresIsolation(source, relPath = "") {
  if (relPath.includes(".integration.test.")) return true;
  if (MOCK_OR_STUB_RE.test(source)) return true;
  if (PROCESS_ENV_RE.test(source)) return true;
  if (PROCESS_STATE_RE.test(source)) return true;
  if (GLOBAL_OBJECT_RE.test(source)) return true;
  if (USE_FAKE_TIMERS_RE.test(source) && !USE_REAL_TIMERS_RE.test(source)) return true;
  if (SPY_ON_RE.test(source) && !RESTORE_SPY_RE.test(source)) return true;
  return false;
}

/**
 * Walks directories rooted at each `include` glob's static prefix and returns
 * POSIX-relative paths matching at least one `include` pattern.
 *
 * @param {string} rootDir
 * @param {readonly string[]} include
 * @returns {string[]}
 */
function collectIncludedFiles(rootDir, include) {
  const scanDirs = new Set();
  for (const pattern of include) {
    const wildcardIdx = pattern.search(/[*?{[]/);
    const staticPrefix = wildcardIdx === -1 ? pattern : pattern.slice(0, wildcardIdx);
    const dirRel = staticPrefix.includes("/")
      ? staticPrefix.slice(0, staticPrefix.lastIndexOf("/"))
      : "";
    scanDirs.add(dirRel ? join(rootDir, dirRel) : rootDir);
  }

  const found = new Set();
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        const rel = relative(rootDir, join(dir, entry.name)).split(sep).join("/");
        if (include.some((pattern) => posix.matchesGlob(rel, pattern))) {
          found.add(rel);
        }
      }
    }
  };
  for (const dir of scanDirs) walk(dir);
  return [...found].sort();
}

/**
 * Splits a node Vitest config into `isolated` (`isolate: true`) and `shared`
 * (`isolate: false`) inline projects based on live test-file contents.
 *
 * Keeps root-level `setupFiles`, `env`, and `maxWorkers` alongside `projects`
 * so Stryker configs (which spread `baseConfig.test` and drop `projects`) and
 * config pin tests keep reading the exact same scalars, while each inline
 * project sets `extends: false` so setup files are never concatenated twice.
 *
 * @param {import("vitest/config").ViteUserConfig} config
 * @param {string} rootDir
 * @returns {import("vitest/config").ViteUserConfig}
 */
function splitByIsolation(config, rootDir) {
  const { test, ...vite } = config;
  const include = test?.include ?? ["**/*.{test,spec}.?(c|m)[jt]s?(x)"];
  const files = collectIncludedFiles(rootDir, include);
  const pureFiles = files.filter((rel) => {
    const source = readFileSync(join(rootDir, rel), "utf8");
    return !requiresIsolation(source, rel);
  });

  if (pureFiles.length === 0) return config;

  const { coverage, reporters, outputFile, include: _inc, ...shared } = test;
  const baseExclude = shared.exclude ?? configDefaults.exclude;

  const isolatedProject = {
    ...vite,
    extends: false,
    test: {
      ...shared,
      name: "isolated",
      isolate: true,
      include,
      exclude: [...baseExclude, ...pureFiles],
    },
  };

  const sharedProject = {
    ...vite,
    extends: false,
    test: {
      ...shared,
      name: "shared",
      isolate: false,
      include: pureFiles,
    },
  };

  return {
    ...vite,
    test: {
      ...shared,
      coverage,
      reporters,
      outputFile,
      projects: [isolatedProject, sharedProject],
    },
  };
}

/**
 * Node-environment vitest preset. Environment defaults to "node".
 *
 * @param {import("./node.js").NodeVitestPresetOptions} options
 * @returns {import("vitest/config").ViteUserConfig}
 */
export function defineVitestConfig({ splitPureIsolationDir, ...options }) {
  const config = buildVitestPreset(options);
  return splitPureIsolationDir ? splitByIsolation(config, splitPureIsolationDir) : config;
}
