import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    // 60s, not 15s: v8 coverage slows some tests several-fold, and a
    // pnpm-lock.yaml touch cold-busts every turbo task and roughly doubles
    // durations — the mechanism that red main at #3588 and via deposits.test.ts.
    testTimeout: 60000,
    // Independent static/repo-audit tests: per-file isolation is pure startup
    // overhead (#10788). CI-side A/B decides; revert if flat or worse (ledger #10180).
    isolate: false,
    // Most slow scripts tests wait on child subprocesses (git/eslint/prettier/turbo),
    // leaving 4-vCPU runners idle at vitest's default 3 workers (#10009).
    maxWorkers: 6,
    // Background maintenance locks .git/objects after a commit, which breaks a
    // fixture's cpSync when the lock vanishes mid-copy.
    env: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "maintenance.auto",
      GIT_CONFIG_VALUE_0: "false",
    },
    // This config runs vitest directly, not through turbo's ^build, so fail
    // fast naming any unbuilt workspace dist instead of a bare resolver error
    // (#6840).
    globalSetup: [fileURLToPath(new URL("./scripts-test-dist-preflight.mjs", import.meta.url))],
    setupFiles: [
      fileURLToPath(new URL("../packages/config/vitest/warning-guard.js", import.meta.url)),
    ],
    include: ["scripts/__tests__/**/*.test.mjs"],
    reporters: ["default", "junit"],
    outputFile: { junit: "scripts/test-results/junit.xml" },
    coverage: {
      provider: "v8",
      reportsDirectory: "scripts/coverage",
      // ["text", "json"] under CI: nothing there reads the html site (one page per
      // covered file). ci.yml's coverage artifact upload, its codecov upload and both
      // of its coverage thresholds name coverage/coverage-final.json only, and this
      // suite's html pass cost 8.7s of its 127s cold coverage run (#10009). Pinned by
      // __tests__/scripts-vitest-coverage-reporter.test.mjs.
      reporter: process.env.CI ? ["text", "json"] : ["text", "json", "html"],
      include: ["scripts/**/*.mjs", "scripts/**/*.js"],
      exclude: ["scripts/__tests__/**", "scripts/coverage/**"],
    },
  },
});
