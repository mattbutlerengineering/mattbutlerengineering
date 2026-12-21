import { defineConfig, devices } from "@playwright/test";

// `ubuntu-latest` is 4 vCPU on this public repo, shared with `vite preview`.
const MAX_WORKERS = 4;

/**
 * Marketing is a static `vite preview` site with no backend and `fullyParallel: true`,
 * so CI can safely run multiple workers (`MARKETING_E2E_WORKERS=2`) to cut wall time
 * roughly in half while local runs keep one worker by default.
 */
export function resolveMarketingE2eWorkers(): number {
  const raw = process.env.MARKETING_E2E_WORKERS ?? "";
  if (!/^\d+$/.test(raw)) return 1;
  return Math.min(Math.max(Number(raw), 1), MAX_WORKERS);
}

export default defineConfig({
  testDir: "./e2e",
  // visual.spec.ts belongs to playwright.visual.config.ts (Linux-only
  // baselines, its own workflow); running it here would double-run it.
  // workflow-coverage.test.ts is a vitest-only guard that matches Playwright's
  // default testMatch — excluded by exact name, a11y.test.ts stays collected.
  testIgnore: ["**/visual.spec.ts", "**/workflow-coverage.test.ts"],
  outputDir: "./e2e/test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: resolveMarketingE2eWorkers(),
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: "http://localhost:3000",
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

  webServer: {
    // CI serves the production build (`vite preview`) — marketing has no
    // backend proxy to keep warm, so there's no reason to pay for the dev
    // server's HMR overhead. Locally, `pnpm dev` gives fast iteration.
    // `pnpm exec vite preview` (not `pnpm preview --`) because the preview
    // script's own subcommand ("vite preview") means pnpm's `--` separator
    // gets forwarded as a literal `--` to vite's CLI parser, which then
    // treats --port/--strictPort as positional args and silently ignores them.
    command: process.env.CI
      ? "pnpm exec vite preview --port 3000 --strictPort"
      : "pnpm dev -- --port 3000 --strictPort",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
