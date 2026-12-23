import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // csp.spec.ts belongs to playwright.csp.config.ts, which serves the built
  // output under the real production CSP. visual.spec.ts belongs to
  // playwright.visual.config.ts, which serves the built output for pixel
  // baselines (ADR-074). Running either here would point it at `vite dev`.
  testIgnore: ["**/csp.spec.ts", "**/visual.spec.ts"],
  outputDir: "./e2e/test-results",
  snapshotPathTemplate: "{testDir}/screenshots/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: "http://localhost:5173/rialto/",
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
    command: "pnpm --filter @mbe/rialto-web dev -- --port 5173 --strictPort",
    url: "http://localhost:5173/rialto/",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
