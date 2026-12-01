import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    // 60s, not 15s: visual-defect-reproduction.test.mjs runs 49 whole-image
    // pixel loops, and v8 coverage costs 8.3x over that shape (measured: 3859ms
    // -> 32123ms for the same file). Slowest single test in CI is 7.63s, but a
    // pnpm-lock.yaml touch cold-busts every turbo task and roughly doubles
    // durations — the mechanism that red main at #3588 and via deposits.test.ts.
    // 1.97x headroom was not enough to survive that; this is ~7.9x.
    // visual-defect-reproduction.test.mjs itself now runs outside the coverage
    // pass (see test:coverage in package.json and
    // __tests__/scripts-coverage-exclusions.test.mjs): it adds no coverage and
    // timed out under it on main once #5931 doubled its baselines to 99.
    testTimeout: 60000,
    // Independent static/repo-audit tests: per-file isolation is pure startup
    // overhead (#10788). CI-side A/B decides; revert if flat or worse (ledger #10180).
    isolate: false,
    // This config runs vitest directly, not through turbo's ^build, so fail
    // fast naming any unbuilt workspace dist instead of a bare resolver error
    // (#6840).
    globalSetup: [fileURLToPath(new URL("./scripts-test-dist-preflight.mjs", import.meta.url))],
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
