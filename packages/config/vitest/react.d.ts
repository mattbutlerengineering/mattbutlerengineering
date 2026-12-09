import type { ViteUserConfig } from "vitest/config";
import type { VitestPresetOptions } from "#vitest-base";

export type { CoverageThresholds, VitestCoverageOptions, VitestPresetOptions } from "#vitest-base";

export interface ReactVitestPresetOptions extends VitestPresetOptions {
  /**
   * Test-file globs that need the DOM. When set, only these run under `environment` with
   * `extend.test.setupFiles`; every other `include` file runs in a node project with no
   * setup files, so a DOM-needing file left out fails with "document is not defined".
   */
  domInclude?: string[];
  /**
   * Pool for the `domInclude` project only (required together with it — passing this
   * alone throws, rather than silently leaving the pool unchanged). jsdom is built once
   * per test file; `"vmThreads"` builds it once per worker instead and keeps per-file
   * isolation. The node project builds no jsdom, so it stays on the default pool.
   */
  domPool?: NonNullable<NonNullable<ViteUserConfig["test"]>["pool"]>;
  /**
   * `domInclude` globs that cannot run under `domPool` (required together with it).
   * They get a third project, `dom-default-pool`, with the same environment and setup
   * files but the default pool, and are excluded from the pooled `dom` project. Use it
   * for a test that stubs a `[LegacyUnforgeable]` global such as `window.location`,
   * which a `vmThreads` VM window makes non-configurable and non-writable.
   */
  domPoolExclude?: string[];
  /**
   * `isolate` for the node project only (required together with `domInclude` — passing
   * this alone throws, rather than silently dropping isolation for the dom files too).
   * `false` reuses workers across the node project's files instead of spawning one per
   * file; that project builds no jsdom and loads no setup file, so it holds no per-file
   * global state to leak. The dom project always keeps per-file isolation.
   */
  nodeIsolate?: boolean;
}

/** React vitest preset: jsdom environment (overridable) + @vitejs/plugin-react. */
export declare function defineVitestConfig(options: ReactVitestPresetOptions): ViteUserConfig;
