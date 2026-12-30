import type { ViteUserConfig } from "vitest/config";
import type { VitestPresetOptions } from "#vitest-base";

export type { CoverageThresholds, VitestCoverageOptions, VitestPresetOptions } from "#vitest-base";

/** Node-environment vitest preset. Environment defaults to "node". */
export declare function defineVitestConfig(options: VitestPresetOptions): ViteUserConfig;

/** Returns true when a test file's source requires per-file worker isolation. */
export declare function requiresTestIsolation(fileName: string, source: string): boolean;

/**
 * Walks `roots` (relative to `rootDir`) and partitions test files matching
 * `extensions` (default `[".test.ts"]`) into `shared` (`isolate: false`) and
 * `isolated` (`isolate: true`).
 */
export declare function partitionPureVitestFiles(
  rootDir: string,
  roots: readonly string[],
  extensions?: readonly string[]
): { shared: string[]; isolated: string[] };
