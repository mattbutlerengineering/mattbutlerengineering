import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineVitestConfig, partitionPureVitestFiles } from "@mbe/config/vitest/node";

const require = createRequire(import.meta.url);
const WARNING_GUARD_SETUP_FILE = require.resolve("@mbe/config/vitest/warning-guard");

// The CI integration step names its files explicitly. They share one Postgres
// instance and time out during setup with the unit suite's six workers.
const integrationRun = process.argv.some((arg) => arg.endsWith(".integration.test.ts"));

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const SETUP_FILE = fileURLToPath(new URL("./vitest.setup.ts", import.meta.url));

const EXTERNAL_WORKSPACE_DEPS = [/^@mbe\/types($|\/)/, /\/packages\/types\/dist\//];

const base = defineVitestConfig({
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 60,
      branches: 40,
      functions: 60,
      statements: 60,
    },
  },
  extend: {
    test: {
      // Absolute: Stryker runs vitest from a sandbox copy and would resolve a
      // relative path against the wrong root (#9616).
      setupFiles: [SETUP_FILE],
      server: { deps: { external: EXTERNAL_WORKSPACE_DEPS } },
      // Vitest's default worker budget is `availableParallelism() - 1` = 3 on the
      // 4-vCPU runner, and at 3 this pool waits rather than computes: `import` is
      // 48% of its tracked time (814 modules evaluated 1,712 times across 362
      // isolated files). This suite is the longest task in `ci.yml`'s
      // `Test (Node 22, rest)` leg on a cache miss (155.4s of job 155843928059,
      // finishing last), so that idle time is the leg's tail. A/B/A/B on a 4-vCPU
      // box, same commit, all 338 files and 5,432 tests green in every cell:
      // 99.89/101.94s at the default against 83.83/85.85s at 6 (mean 100.92 ->
      // 84.84s, -15.9%, non-overlapping); with `--coverage`, 120.15 -> 104.23s
      // (-13.2%). Measure it with `env -u VITEST_MAX_WORKERS`: `.claude/settings.json`
      // sets that var to 6 for every Claude session and the env var overrides the
      // resolved config, so a "default" cell run without it silently runs at 6.
      // Same precedent and root cause as packages/rialto and apps/hospitality.
      // Pinned by `src/test/vitest-max-workers.test.ts` (#10009).
      ...(integrationRun ? {} : { maxWorkers: 6 }),
      testTimeout: 15000,
      // buildApp() Fastify cold-start in beforeEach can exceed the 10s default
      // hook timeout on a loaded CI runner (guests.test.ts flaked on Node 22).
      // Integration suites queue for one advisory lock in `beforeAll`, and all of them together
      // take about 30s, so the last in line waits longer than that.
      hookTimeout: integrationRun ? 90000 : 15000,
      env: {
        AUTH_BYPASS_IN_TESTS: "true",
        MANAGE_TOKEN_SECRET: "test-manage-token-secret",
        DEMO_SESSION_SECRET: "test-demo-session-secret",
        UNSUBSCRIBE_TOKEN_SECRET: "test-unsubscribe-token-secret",
        STRIPE_SECRET_KEY: "sk_test_placeholder",
        STRIPE_WEBHOOK_SECRET: "whsec_test_placeholder",
        PUBLIC_API_BASE_URL: "https://api.test.invalid",
      },
    },
  },
});

let config: typeof base;

if (integrationRun) {
  // These suites run against real Postgres, where `pool_alert` and `slow_query`
  // telemetry and pg's own deprecation notice depend on machine timing. The
  // warning guard would fail healthy tests, so it covers the unit run only.
  // `base.test.setupFiles` already holds the preset's guard entry.
  config = {
    ...base,
    test: { ...base.test, setupFiles: [SETUP_FILE] },
  };
} else {
  const { shared: sharedFiles, isolated: isolatedFiles } = partitionPureVitestFiles(ROOT_DIR, [
    "src",
  ]);
  const { test: baseTest, ...vite } = base;
  const {
    coverage,
    reporters,
    outputFile,
    include: _include,
    setupFiles: _setupFiles,
    ...projectBase
  } = baseTest ?? {};

  config = {
    ...vite,
    test: {
      ...projectBase,
      coverage,
      reporters,
      outputFile,
      setupFiles: [WARNING_GUARD_SETUP_FILE, SETUP_FILE],
      maxWorkers: 6,
      projects: [
        {
          ...vite,
          extends: false,
          test: {
            ...projectBase,
            name: "isolated",
            isolate: true,
            setupFiles: [WARNING_GUARD_SETUP_FILE, SETUP_FILE],
            include: isolatedFiles,
          },
        },
        {
          ...vite,
          extends: false,
          test: {
            ...projectBase,
            name: "shared",
            isolate: false,
            setupFiles: [WARNING_GUARD_SETUP_FILE],
            include: sharedFiles,
          },
        },
      ],
    },
  };
}

export default config;
