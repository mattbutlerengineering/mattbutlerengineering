import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineVitestConfig, partitionPureVitestFiles } from "@mbe/config/vitest/node";

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const { shared: sharedFiles, isolated: isolatedFiles } = partitionPureVitestFiles(
  ROOT_DIR,
  ["."],
  [".test.js"]
);

/**
 * The edge worker is plain ESM JavaScript (no build step, no tsconfig), so it
 * uses a .mjs config like scripts/ rather than the .ts configs the TypeScript
 * packages use.
 */
const base = defineVitestConfig({
  extend: {
    test: {
      // vitest's 5s default is not enough for the /health/system fan-out under
      // CI's ~40-task concurrent monorepo run, which any pnpm-lock.yaml change
      // triggers by cache-busting every turbo task (see .claude/rules/gotchas.md
      // § CI). edge-router.test.js's "returns coarse health response without
      // auth token" timed out at 5000ms on #5626, a dependency bump that
      // touches no worker code. Same class as tools/cli, services/reservations,
      // services/agent and services/users.
      testTimeout: 15000,
    },
  },
  coverage: {
    include: ["**/*.js"],
    exclude: ["**/*.test.js", "**/node_modules/**", "**/dist/**"],
    // Floors set just under the suite's standing numbers at the time it was
    // first wired into CI: 91.5% lines, 81% branches, 95.3% functions,
    // 90.8% statements.
    thresholds: {
      lines: 88,
      branches: 78,
      functions: 92,
      statements: 88,
    },
  },
});

const { test: baseTest, ...vite } = base;
const { coverage, reporters, outputFile, include: _include, ...projectBase } = baseTest ?? {};

/**
 * Of the 34 `*.test.js` files here, only 10 use none of `requiresTestIsolation`'s
 * leak-risk patterns (`vi.mock`/`spyOn`/`stubGlobal`, `globalThis.`, `process.env`, ...);
 * the rest stay fully isolated. Per-file isolation on the 10 pure files is spawn
 * overhead with nothing to protect against: vitest's own run measured
 * "34 workers spawned ... at least ~460ms faster with isolate: false" before this
 * change. Same mechanism as services/reservations, services/agent,
 * packages/agent-core, packages/service-bootstrap and tools/cli (#10009, #10788) —
 * `requiresTestIsolation` re-audits every file on each run, so a future file that
 * adds a mock or a global stub is classified `isolated` automatically, with no
 * allowlist to go stale.
 */
export default {
  ...vite,
  test: {
    ...projectBase,
    coverage,
    reporters,
    outputFile,
    projects: [
      {
        ...vite,
        extends: false,
        test: {
          ...projectBase,
          name: "isolated",
          isolate: true,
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
          include: sharedFiles,
        },
      },
    ],
  },
};
