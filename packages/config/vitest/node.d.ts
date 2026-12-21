import type { ViteUserConfig } from "vitest/config";
import type { VitestPresetOptions } from "#vitest-base";

export type { CoverageThresholds, VitestCoverageOptions, VitestPresetOptions } from "#vitest-base";

export interface NodeVitestPresetOptions extends VitestPresetOptions {
  /**
   * Package root directory (e.g. `import.meta.dirname`). When set, splits the
   * included test files into two Vitest projects:
   * - `shared` (`isolate: false`): pure test files with no module mocks,
   *   `process.env` or `globalThis`/`global` references, unrestored fake timers
   *   or spies, process-wide state mutations, or `.integration.test.` suffix.
   * - `isolated` (`isolate: true`): every other included file.
   *
   * Because classification runs from live file contents at config load, adding
   * `vi.mock(...)` or env/global state to a test file automatically moves it to
   * `isolated` on the next run without manual config maintenance.
   */
  splitPureIsolationDir?: string;
}

/** Returns true when a test file must run in an isolated worker (`isolate: true`). */
export declare function requiresIsolation(source: string, relPath?: string): boolean;

/** Node-environment vitest preset. Environment defaults to "node". */
export declare function defineVitestConfig(options: NodeVitestPresetOptions): ViteUserConfig;
