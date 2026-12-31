import { defineConfig, devices } from "@playwright/test";
import baseConfig from "./playwright.config";

/**
 * Responsive audit: one screenshot plus a layout probe per route x width
 * (375, 768, 1024, 1440). Report-only; nothing here is pixel-compared.
 * Signs in with a fake OIDC session, so no Auth0 credentials are needed:
 *   pnpm --dir apps/hospitality exec playwright test --config playwright.responsive.config.ts
 */
const BASE_URL = "http://localhost:3002/hospitality/";
process.env.TZ = "UTC";

export default defineConfig({
  ...baseConfig,
  testIgnore: [],
  testMatch: /responsive-audit\.spec\.ts$/,
  workers: 1,
  // Zero retries (below): a flaky audit should fail, not self-heal.
  retries: 0,
  reporter: [["list"]],
  use: {
    ...baseConfig.use,
    baseURL: BASE_URL,
    timezoneId: "UTC",
    // Cloud routine sandboxes ship a Chromium that Playwright does not find by itself.
    launchOptions: { executablePath: process.env.UI_QUALITY_CHROMIUM || undefined },
  },
  projects: [
    { name: "setup", testMatch: /responsive-auth\.setup\.ts/ },
    // Touch widths run with a coarse pointer so `(pointer: coarse)` rules apply, as on a phone or iPad.
    {
      name: "touch",
      testMatch: /responsive-audit\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        hasTouch: true,
        storageState: "e2e/.auth/responsive.json",
      },
      dependencies: ["setup"],
    },
    {
      name: "mouse",
      testMatch: /responsive-audit\.spec\.ts$/,
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/responsive.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    command: "pnpm exec vite --port 3002 --strictPort",
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_AUTH_AUTHORITY: "https://responsive-audit.invalid",
      VITE_AUTH_CLIENT_ID: "responsive-audit",
      VITE_API_URL: "http://localhost:3002",
      // Checkout shows no deposit form without a key. This one opens nothing: the audit
      // answers js.stripe.com itself.
      VITE_STRIPE_PUBLISHABLE_KEY: "pk_test_responsive_audit",
    },
  },
});
