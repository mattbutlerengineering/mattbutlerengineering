import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";

export const WARNING_GUARD_SETUP_FILE = fileURLToPath(
  new URL("./warning-guard.js", import.meta.url)
);

const DEFAULT_REPORTER = ["text", "json", "html"];

/**
 * CI reads no part of the html report, which is a browsable site of one page per covered
 * source file: `ci.yml`'s coverage artifact upload, its codecov upload and both of its
 * coverage thresholds name `coverage/coverage-final.json` only, and vitest enforces the
 * per-package `thresholds` itself. Writing the site anyway cost 14.2s of `apps/hospitality`'s
 * 301s coverage run (688 pages), measured twice per setting (#10009).
 *
 * `CI` is in turbo's `globalPassThroughEnv`, not its hashed env, so this does not split the
 * cache between CI and a developer machine: the only difference is whether the restored
 * `coverage/**` output carries the unread site. Run `--coverage.reporter=html` to get it
 * on demand.
 */
const CI_REPORTER = ["text", "json"];

/**
 * Builds a vitest UserConfig from the axes that actually vary across the
 * workspace's per-package configs, optionally layering a variant-specific
 * preset config (e.g. the react plugin) and the caller's own overrides.
 *
 * @param {import("./base.js").VitestPresetOptions} options
 * @param {import("vitest/config").ViteUserConfig} [presetConfig]
 * @returns {import("vitest/config").ViteUserConfig}
 */
export function buildVitestPreset(options, presetConfig = {}) {
  const testConfig = {
    globals: options.globals ?? true,
    environment: options.environment ?? "node",
    testTimeout: 15000,
    setupFiles: [WARNING_GUARD_SETUP_FILE],
    ...(options.include ? { include: options.include } : {}),
    reporters: ["default", "junit"],
    outputFile: { junit: "test-results/junit.xml" },
    coverage: {
      provider: "v8",
      reporter: options.coverage.reporter ?? (process.env.CI ? CI_REPORTER : DEFAULT_REPORTER),
      include: options.coverage.include,
      exclude: options.coverage.exclude,
      thresholds: options.coverage.thresholds,
    },
  };

  const base = defineConfig({ test: testConfig });
  const withPreset = mergeConfig(base, presetConfig);
  return options.extend ? mergeConfig(withPreset, options.extend) : withPreset;
}
