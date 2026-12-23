import { defineConfig } from "@playwright/test";
import baseConfig from "./playwright.config";

/**
 * Marketing's visual regression floor
 * (docs/features/ui-quality-loop/architecture.md § Components "VR floor").
 *
 * Collects only e2e/visual.spec.ts (the base config ignores it) and serves the
 * built dist with `vite preview`, so what is screenshotted is what ships.
 * Baselines are not tracked: see scripts/visual-baselines.mjs.
 *
 *   pnpm --dir apps/marketing exec vite build
 *   pnpm --dir apps/marketing exec playwright test --config playwright.visual.config.ts
 */

const BASE_URL = "http://localhost:4176/";

process.env.TZ = "UTC";

export default defineConfig({
  ...baseConfig,
  testIgnore: [],
  testMatch: /visual\.spec\.ts$/,
  workers: 1,
  snapshotPathTemplate: "{testDir}/screenshots/{arg}{ext}",
  expect: {
    toHaveScreenshot: {
      // MEASURED, not chosen: scripts/visual-tolerance-rule.mjs's verdict `ok`
      // over the three-leg Linux capture named below (visual-noise-floor.yml,
      // app=marketing). An absolute pixel budget, never a ratio; `threshold` is
      // explicit so Playwright's 0.2 default cannot hide a whole-page shift.
      // scripts/__tests__/visual-tolerance-guard.test.mjs reds if either value
      // moves without its provenance line; re-measure to re-tune.
      // noise-floor: run 41712732463 · ubuntu24 20261026.354.1 · playwright 1.64.1
      // noise-floor-values: threshold=0 maxDiffPixels=304
      threshold: 0,
      maxDiffPixels: 304,
      animations: "disabled",
      caret: "hide",
    },
  },
  use: {
    ...baseConfig.use,
    baseURL: BASE_URL,
    // Rendered times must not depend on the runner's zone (FIXED_NOW is UTC).
    timezoneId: "UTC",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    // `pnpm exec vite preview`, never `pnpm preview -- --port`: pnpm forwards
    // the `--` literally and vite then ignores the flags.
    // The shot is taken from a dedicated build (dist/visual) whose shipped
    // JSON resolves to the frozen e2e/fixtures/visual copies (vite.config.ts).
    command:
      "VISUAL_FROZEN_DATA=1 pnpm exec vite build --outDir dist/visual && pnpm exec vite preview --outDir dist/visual --port 4176 --strictPort",
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
