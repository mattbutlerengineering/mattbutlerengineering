import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";
import { buildVitestPreset, WARNING_GUARD_SETUP_FILE } from "#vitest-base";

/**
 * React vitest preset: jsdom environment (overridable) + @vitejs/plugin-react.
 *
 * With `domInclude`, only those files pay for jsdom and the setup files; see `splitByDom`.
 *
 * @param {import("./react.js").ReactVitestPresetOptions} options
 * @returns {import("vitest/config").ViteUserConfig}
 */
export function defineVitestConfig({
  domInclude,
  domPool,
  domPoolExclude,
  nodeIsolate,
  ...options
}) {
  if (domPool && !domInclude) {
    // Without the split there is no dom project to put the pool on, and silently
    // dropping it would leave a caller believing their suite changed pool.
    throw new Error("domPool requires domInclude: there is no dom project without it");
  }
  if (nodeIsolate !== undefined && !domInclude) {
    // Without the split every file runs in one project, so this would drop isolation for
    // the dom files too -- which breaks them (see splitByDom). Refusing says so.
    throw new Error("nodeIsolate requires domInclude: there is no node project without it");
  }
  if (domPoolExclude?.length && !domPool) {
    // With no pool to opt out of, the third project is the dom project with extra
    // steps: same environment, same setup files, same pool, one more worker pool to
    // start. Refusing says so instead of paying for it silently.
    throw new Error("domPoolExclude requires domPool: there is no pool to opt out of");
  }
  const config = buildVitestPreset({ environment: "jsdom", ...options }, { plugins: [react()] });
  return domInclude ? splitByDom(config, domInclude, domPool, domPoolExclude, nodeIsolate) : config;
}

/**
 * Splits one config into two vitest projects: "dom" (the `domInclude` globs, with the
 * configured environment and setupFiles) and "node" (every other included file, node
 * environment, no setupFiles). jsdom plus a setup file is paid once per test file, so a
 * file that never touches the DOM should not pay it (#10158).
 *
 * The default falls to node on purpose: a new file that needs the DOM and is not in
 * `domInclude` fails at once with "document is not defined", where a jsdom default would
 * only make it slow, silently. Vitest 5 has no `environmentMatchGlobs`, and an inline
 * project that extends the root (the default) concatenates `include` and `setupFiles`,
 * so each project is given the whole config with `extends: false`; coverage and
 * reporters are read from the root only.
 *
 * `domPool` sets the dom project's pool only. jsdom is built once per test file, so a
 * per-worker pool (`vmThreads`) builds it once per worker instead while keeping per-file
 * isolation; the node project never builds jsdom, so it stays on the default pool.
 *
 * `nodeIsolate` sets the node project's `isolate` only. Vitest spawns one worker per test
 * file to isolate it; `false` reuses workers across the project's files instead, which costs
 * the node project no jsdom or setup file, but it shares its module registry and its
 * globals across files, so module singletons, stubbed env/globals and fake timers survive
 * a file boundary; guard tests in the consuming app (hospitality: `no-module-scope-timezone`
 * and `no-unrestored-fake-timers`) keep the known leak classes out. The dom project MUST
 * keep isolation: measured on
 * `apps/hospitality` 2026-12-09, dropping it there shares jsdom globals, the i18next
 * singleton and the mounted DOM across files and fails 2,381 assertions, while also running
 * slower than the isolated baseline.
 *
 * `domPoolExclude` names the `domInclude` files that cannot run under `domPool` — under
 * `vmThreads` a VM window's `[LegacyUnforgeable]` globals (`location` and its `reload`)
 * are non-configurable and non-writable, so a test that stubs one cannot run there at
 * all. Those globs move to a third project, `dom-default-pool`, with the same
 * environment and setup files but no pool override, and are excluded from the pooled
 * `dom` project so no file runs twice. The alternative — weakening the assertion, or
 * sharing the module registry with `isolate: false` — would drop a live protection to
 * buy the pool (#10009).
 */
function splitByDom(config, domInclude, domPool, domPoolExclude, nodeIsolate) {
  const { test, ...vite } = config;
  const { coverage, reporters, outputFile, include, setupFiles, environment, ...shared } = test;
  const baseExclude = shared.exclude ?? configDefaults.exclude;
  const unpooled = domPoolExclude ?? [];
  const dom = {
    ...shared,
    name: "dom",
    environment,
    setupFiles,
    include: domInclude,
    ...(domPool ? { pool: domPool } : {}),
    ...(unpooled.length ? { exclude: [...baseExclude, ...unpooled] } : {}),
  };
  const domDefaultPool = {
    ...shared,
    name: "dom-default-pool",
    environment,
    setupFiles,
    include: unpooled,
  };
  const node = {
    ...shared,
    name: "node",
    environment: "node",
    setupFiles: [WARNING_GUARD_SETUP_FILE],
    ...(nodeIsolate === undefined ? {} : { isolate: nodeIsolate }),
    ...(include ? { include } : {}),
    // Every dom glob, pooled or not, stays out of node: an unpooled file still needs
    // jsdom, and falling to node would fail it with "document is not defined".
    exclude: [...baseExclude, ...domInclude, ...unpooled],
  };
  return {
    ...vite,
    test: {
      coverage,
      reporters,
      outputFile,
      projects: [
        { ...vite, extends: false, test: dom },
        ...(unpooled.length ? [{ ...vite, extends: false, test: domDefaultPool }] : []),
        { ...vite, extends: false, test: node },
      ],
    },
  };
}
