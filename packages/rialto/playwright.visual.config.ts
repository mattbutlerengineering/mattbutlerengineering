import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config for Rialto visual regression tests.
 *
 * Each Storybook story is screenshotted against the baseline main
 * produced (scripts/visual-baselines.mjs), planted in src/test/visual/__screenshots__/. Pixel-diff tolerance: 1%.
 *
 * Run tests:
 *   pnpm --dir packages/rialto test:visual
 *
 * Baselines are not tracked, and merging an intentional change approves it.
 * For a local before/after, run test:visual:update on the base branch first.
 */
const BASE_URL = "http://localhost:6006";

process.env.TZ = "UTC";

export default defineConfig({
  testDir: "./src/test/visual",
  // Restrict to *.spec.ts — this dir also holds *.test.ts vitest unit tests
  // (e.g. story-url.test.ts) that must NOT be collected as Playwright tests.
  testMatch: "**/*.spec.ts",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  // Failure output (*-actual.png / *-diff.png) must land inside
  // __screenshots__/ because the rialto-visual workflow uploads only that
  // directory as its failure artifact — CI actuals are what baselines get
  // regenerated from (#3305). "test-results" is gitignored at any depth.
  outputDir: "./src/test/visual/__screenshots__/test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",

  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
      caret: "hide",
    },
  },

  use: {
    baseURL: BASE_URL,
    timezoneId: "UTC",
    screenshot: "off",
    video: "off",
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 720 },
      },
    },
  ],

  webServer: {
    command:
      "pnpm exec storybook build --quiet && pnpm exec vite preview --outDir storybook-static --port 6006 --strictPort",
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
