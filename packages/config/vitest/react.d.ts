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
}

/** React vitest preset: jsdom environment (overridable) + @vitejs/plugin-react. */
export declare function defineVitestConfig(options: ReactVitestPresetOptions): ViteUserConfig;
