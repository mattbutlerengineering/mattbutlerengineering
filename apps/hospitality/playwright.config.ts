import { defineConfig, devices } from "@playwright/test";

// `ubuntu-latest` is 4 vCPU on this public repo, and the vite dev server runs
// in the same container, so nothing above this is reachable.
const MAX_WORKERS = 4;

// The browser runs in UTC (`use.timezoneId` below), so Node must too: specs build fixture times
// with local `Date` math (e2e/local-day.ts). Every worker loads this file, so each gets the zone.
process.env.TZ = "UTC";

/**
 * How many Playwright workers this config may use, read from the workflow.
 *
 * Two workflows share this config with opposite isolation guarantees, so the
 * count cannot be a constant:
 *
 * - `e2e.yml` runs it against a REAL backend, three shards on three runners,
 *   each with its own postgres and services. Two workers there would put two
 *   specs in one database, mutating the same venue's reservations. It sets
 *   nothing, so it keeps one worker.
 * - `e2e-screenshots.yml` runs it with NO backend, unsharded, on ONE runner:
 *   its dev server answers `/api/v1/*` with ECONNREFUSED, so the specs are
 *   `page.route`-mocked and share no database. There `871 tests using 1
 *   worker` cost 47.8 minutes serially (run 47785241486) and, being a single
 *   job, its runner minutes are its wall minutes.
 *
 * Anything that is not a positive integer falls back to one worker: Playwright
 * reads a `NaN` as "use every core", which would starve the dev server.
 * Pinned by `playwright-workers.test.ts`. Refs #10009.
 */
export function resolveE2eWorkers(): number {
  const raw = process.env.HOSPITALITY_E2E_WORKERS ?? "";
  if (!/^\d+$/.test(raw)) return 1;
  return Math.min(Math.max(Number(raw), 1), MAX_WORKERS);
}

/**
 * How this suite's app is SERVED, read from the workflow.
 *
 * Every test gets a fresh context, so every `goto` re-fetches the module graph
 * cold: **267 requests** under `vite dev` against **26** over the production
 * bundle, measured at **1898 ms vs 1252 ms** per cold navigation on this
 * repo's checkout (12 each, same rendered page). Both CI workflows therefore
 * opt in, and a local `pnpm test:e2e` keeps the dev server it already has.
 *
 * Preview needs no `dist/` from an earlier step: the command below runs
 * `vite build` itself. `e2e.yml` builds `@mbe/hospitality^...` — the CARET
 * form, the app's dependencies and NOT the app — and that is exactly the
 * workspace closure this build resolves against (#7042); measured on this
 * checkout with `dist/` deleted, `vite build` from the caret closure alone
 * succeeded in 1.53 s. The shards' API calls keep working because vite
 * resolves `preview.proxy` from `server.proxy` (`proxy: preview?.proxy ??
 * server.proxy`, vite 8.4.1), so the real backend is proxied as before.
 *
 * Preview stays opt-in all the same: anything but an explicit `"1"` keeps the
 * dev server, so an unexpanded `${{ }}` degrades to the slower server rather
 * than to a silently misconfigured one.
 *
 * Unmocked API calls are unaffected: vite resolves `preview.proxy` from
 * `server.proxy`, so both servers answer the dead upstream with
 * `502 text/plain`.
 *
 * Pinned by `playwright-webserver.test.ts`. Refs #10009.
 */
export function resolveE2eWebServer() {
  const url = "http://localhost:3002/hospitality/";
  if (process.env.HOSPITALITY_E2E_PREVIEW !== "1") {
    return {
      command: "pnpm --filter @mbe/hospitality dev -- --port 3002 --strictPort",
      url,
      reuseExistingServer: true,
      timeout: 60_000,
    };
  }
  return {
    // The build bakes in the VITE_* env this process holds, so it has to run
    // HERE and not as an earlier workflow step. `pnpm exec vite preview`,
    // never `pnpm preview -- --port`: pnpm forwards the `--` literally and
    // vite then ignores the flags (the playwright.visual.config.ts lesson).
    command: "pnpm exec vite build && pnpm exec vite preview --port 3002 --strictPort",
    url,
    // Reusing a dev server already on :3002 would skip the build and test a
    // stale or dev-served bundle while reporting preview timings.
    reuseExistingServer: false,
    // Startup now includes that build, so it gets the same budget as the
    // identical build+preview command in playwright.visual.config.ts.
    timeout: 180_000,
  };
}

export default defineConfig({
  testDir: "./e2e",
  // journeys/ runs against the LIVE site and writes production data — it is
  // driven only by .github/workflows/venue-journey.yml via
  // playwright.journey.config.ts, never by the PR-time E2E suite.
  //
  // workflow-coverage.test.ts is a vitest-only file (run via
  // apps/hospitality's vitest.config.ts, not Playwright) that happens to sit
  // in e2e/ and match Playwright's default testMatch. Excluded by exact
  // filename — NOT a blanket "**/*.test.ts" — because a11y.test.ts is a real
  // Playwright spec that also uses .test.ts naming and must stay collected.
  //
  // Vitest files under fixtures/ (including nested ones such as
  // fixtures/chat-stream/*.test.tsx) mirror vitest.config.ts's
  // `e2e/fixtures/**/*.test.{ts,tsx}` include and must stay out of Playwright.
  //
  // visual.spec.ts and chat-visual.spec.ts belong to playwright.visual.config.ts (Linux-only
  // baselines, its own workflow); running it here would double-run it.
  //
  // responsive-audit.spec.ts and responsive-auth.setup.ts belong to
  // playwright.responsive.config.ts (fake OIDC session, touch and mouse
  // projects, report-only; ADR-055). Under this config the audit ran its 1440
  // cases on the Auth0 project, where public routes have no mock and no
  // controls, and the setup file would try to sign in a second time.
  testIgnore: [
    "**/responsive-audit.spec.ts",
    "**/responsive-auth.setup.ts",
    "**/fixtures/**/*.test.{ts,tsx}",
    "**/journeys/**",
    "**/mid-month-clock.test.ts",
    "**/workflow-coverage.test.ts",
    "**/cancelled-message-locator.test.ts",
    "**/timeline-stale-focus.test.ts",
    "**/timeline-phone-dialogs.test.ts",
    "**/click-when-settled.test.ts",
    "**/ui-quality-invite-mock.test.ts",
    "**/ui-quality-proposal-mock.test.ts",
    "**/launch-demo/*.test.ts",
    "**/visual.spec.ts",
    "**/chat-visual.spec.ts",
  ],
  outputDir: "./e2e/test-results",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Parallelism stays at FILE level: `fullyParallel` is false above, so tests
  // inside one spec still run serially in declaration order whatever this is.
  workers: resolveE2eWorkers(),
  // In CI: emit GitHub-native annotations AND a JSON file for failure-rate
  // computation (scripts/e2e-failure-rate.mjs reads playwright-results.json).
  reporter: process.env.CI
    ? [["github"], ["json", { outputFile: "playwright-results.json" }]]
    : "list",

  use: {
    baseURL: "http://localhost:3002/hospitality/",
    actionTimeout: 15_000,
    // CI's runner is already UTC, so this doesn't change CI's behavior. It pins local/non-CI runs
    // to the same zone, so `pinMidMonth` (mid-month-clock.ts) pins a day the suite's UTC-only date
    // math (dayOfNextMonth) agrees with, wherever the suite runs (#12433 follow-up; see
    // availability-hub.spec.ts's "closing one date is at most 5 steps" for the suspected cause).
    timezoneId: "UTC",
    // A CI failure otherwise leaves only the error text. The trace (DOM
    // snapshots, network, console) is kept for a failed test. Not `on-first-retry`: retries are 0,
    // so that mode never records (#12341).
    trace: "retain-on-failure",
    screenshot: "off",
    video: "off",
  },

  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 720 },
        // Load auth session saved by auth.setup.ts — one ROPC call per run.
        storageState: "e2e/.auth/user.json",
      },
      dependencies: ["setup"],
    },
  ],

  webServer: resolveE2eWebServer(),
});
