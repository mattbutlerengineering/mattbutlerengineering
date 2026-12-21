import { defineConfig, devices } from "@playwright/test";

/**
 * Serve the production bundle in CI (`GEN_E2E_PREVIEW=1`), matching
 * `apps/hospitality/playwright.config.ts`. Every test starts a fresh context,
 * so serving the bundled output via `vite preview` avoids cold dev-server
 * module-graph transforms on every navigation while local runs keep `pnpm dev`.
 */
export function resolveGenE2eWebServer() {
  const url = "http://localhost:3005/gen/";
  if (process.env.GEN_E2E_PREVIEW !== "1") {
    return {
      command: "pnpm dev -- --port 3005 --strictPort",
      url,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    };
  }
  return {
    // Build inside the webServer command so VITE_AUTH_* env vars on the test
    // step are baked into the bundle.
    command: "pnpm exec vite build && pnpm exec vite preview --port 3005 --strictPort",
    url,
    reuseExistingServer: false,
    timeout: 180_000,
  };
}

export default defineConfig({
  testDir: "./e2e",
  // Vitest-only unit tests (see vitest.config.ts); a11y.test.ts stays collected.
  testIgnore: ["**/fixtures/*.test.ts"],
  outputDir: "./e2e/test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: "http://localhost:3005/gen/",
    actionTimeout: 15_000,
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
      },
    },
  ],

  webServer: resolveGenE2eWebServer(),
});
