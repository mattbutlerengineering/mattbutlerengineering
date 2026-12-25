import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineVitestConfig, partitionPureVitestFiles } from "@mbe/config/vitest/node";

const require = createRequire(import.meta.url);
const WARNING_GUARD_SETUP_FILE = require.resolve("@mbe/config/vitest/warning-guard");

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const SETUP_FILE = fileURLToPath(new URL("./vitest.setup.ts", import.meta.url));
const { shared: sharedFiles, isolated: isolatedFiles } = partitionPureVitestFiles(ROOT_DIR, [
  "src",
  "evals",
]);

const EXTERNAL_WORKSPACE_DEPS = [/^@mbe\/types($|\/)/, /\/packages\/types\/dist\//];

const base = defineVitestConfig({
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
      // buildApp() Fastify cold-start (plugins, Prisma, JSON schema compilation)
      // can exceed the 5s vitest default under CI's ~40-task concurrent run,
      // which any pnpm-lock.yaml change triggers by cache-busting every turbo
      // task (see .claude/rules/gotchas.md § CI). 18 test files here call
      // buildApp(). Same class as services/reservations and tools/cli.
      testTimeout: 15000,
      hookTimeout: 15000,
      // Workers spend ~70% of wall time in module import/transform under default 3
      // workers on 4-vCPU runners; oversubscribing to 6 matches hospitality/rialto (#10009).
      maxWorkers: 6,
      server: { deps: { external: EXTERNAL_WORKSPACE_DEPS } },
      env: {
        AUTH_AUTHORITY: "https://test.auth0.com/",
        AUTH_AUDIENCE: "https://api.test.com",
        AUTH_BYPASS_IN_TESTS: "true",
      },
    },
  },
});

const { test: baseTest, ...vite } = base;
const { coverage, reporters, outputFile, ...projectBase } = baseTest ?? {};

export default {
  ...vite,
  test: {
    coverage,
    reporters,
    outputFile,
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
