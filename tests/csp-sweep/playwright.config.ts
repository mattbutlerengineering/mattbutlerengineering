import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  testDir: ".",
  testMatch: "**/sweep.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    ...devices["Desktop Chrome"],
    actionTimeout: 15_000,
  },
  webServer: [
    {
      command: "pnpm --dir apps/marketing exec vite preview --port 4174 --strictPort",
      cwd: REPO_ROOT,
      url: "http://localhost:4174/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "pnpm --dir apps/rialto-web exec vite preview --port 4173 --strictPort",
      cwd: REPO_ROOT,
      url: "http://localhost:4173/rialto/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "pnpm --dir apps/hospitality exec vite preview --port 4175 --strictPort",
      cwd: REPO_ROOT,
      url: "http://localhost:4175/hospitality/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "pnpm --dir apps/gen exec vite preview --port 4176 --strictPort",
      cwd: REPO_ROOT,
      url: "http://localhost:4176/gen/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
