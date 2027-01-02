import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";
import thresholds from "./.coverage-thresholds.json" with { type: "json" };
import { BalancedShardSequencer } from "./vitest.shard-sequencer.js";

const config = defineVitestConfig({
  include: [
    "src/**/*.test.{ts,tsx}",
    "scripts/**/*.test.mjs",
    "vite.manualChunks.test.ts",
    "vitest.shard-sequencer.test.ts",
    "playwright-workers.test.ts",
    "playwright-webserver.test.ts",
    "playwright-rules.test.ts",
    "e2e/fixtures/**/*.test.{ts,tsx}",
    "e2e/journeys/**/*.test.ts",
    "e2e/mid-month-clock.test.ts",
    "e2e/workflow-coverage.test.ts",
    "e2e/cancelled-message-locator.test.ts",
    "e2e/ui-quality-invite-mock.test.ts",
    "e2e/ui-quality-feedback-mock.test.ts",
    "e2e/ui-quality-proposal-mock.test.ts",
    "e2e/ui-quality-public-mock-coverage.test.ts",
    "e2e/launch-demo/**/*.test.ts",
  ],
  // Everything else runs under node with no setup file (#10158). A new `.test.ts` that
  // needs the DOM, the i18n runtime or the jest-dom matchers fails there ("document is
  // not defined"): name it here, or follow the component and hook conventions below.
  domInclude: [
    "src/**/*.test.tsx",
    "e2e/fixtures/chat-stream/*.test.tsx",
    "src/hooks/**/*.test.ts",
    "src/**/use*.test.ts",
    "src/constants/auth.test.ts",
    "src/pages/timeline-focus.test.ts",
    "src/lib/arrival-chime.test.ts",
    "src/lib/describe-api-error.test.ts",
    "src/lib/demo-session.test.ts",
    "src/lib/logo-palette-canvas.test.ts",
    "src/components/timeline/seat-guest.test.ts",
    "src/components/booking-widget/formatDepositCancellationTerms.test.ts",
    "src/utils/ics.test.ts",
  ],
  // The node project shares its module registry and its globals across files (vitest resets
  // modules only when isolation is on, and never calls `vi.useRealTimers()`,
  // `vi.unstubAllEnvs()` or `vi.unstubAllGlobals()` between files), so module singletons,
  // stubbed env/globals and fake timers all survive a file boundary. The two guard tests
  // (`no-module-scope-timezone`, `no-unrestored-fake-timers`) keep the known leak classes
  // out. Reusing workers across its 243 files instead of spawning one per file
  // cut the suite from 242.0s to 222.3s locally (654 files, 8969 tests, all green, 4
  // vCPU as on the runner), with workers spawned 654 -> 420. The dom project keeps
  // per-file isolation: without it the i18next locale, jsdom globals and the mounted DOM
  // leak between its 411 files and 2,381 assertions fail (#10009).
  // jsdom is built once per test file under the default pool; vmThreads builds it once per
  // worker while keeping per-file isolation (#10009, #11082). The 6 files excluded below rely
  // on host-realm WebIDL/VM semantics that differ inside a vmThreads VM context:
  //   - AuthConfigError.test.tsx, ConfirmationView.test.tsx: redefine `window.location`
  //     (`[LegacyUnforgeable]` in a VM window).
  //   - sse-client.clean-close.test.tsx: crosses VM/host realms with `ReadableStream`/`Response`.
  //   - DashboardLayout.test.tsx, AvailabilityPage.test.tsx, BookingWidget.test.tsx: module/timer
  //     realm interactions under vmThreads (#11082).
  // All 6 keep the default pool and their assertions unchanged; the other 454 DOM files run pooled.
  domPool: "vmThreads",
  domPoolExclude: [
    "src/components/AuthConfigError.test.tsx",
    "src/components/booking-widget/ConfirmationView.test.tsx",
    "src/components/DashboardLayout.test.tsx",
    "src/lib/sse-client.clean-close.test.tsx",
    "src/pages/AvailabilityPage.test.tsx",
    "src/components/booking-widget/BookingWidget.test.tsx",
    "src/hooks/useDashboardStatsQuery.today.test.tsx",
    "src/pages/BriefingPage.test.tsx",
  ],
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/index.ts", "src/vite-env.d.ts"],
    thresholds,
  },
  extend: {
    resolve: {
      alias: {
        "@": resolve(import.meta.dirname, "./src"),
      },
    },
    css: {
      modules: {
        localsConvention: "camelCase",
      },
    },
    test: {
      // Cold jsdom + rialto renders pass 5 s under load (gotchas.md, cold-cache test timeouts).
      testTimeout: 15000,
      // Vitest's default worker budget is `availableParallelism() - 1` = 3 on the 4-vCPU
      // runner, and at 3 the dom project's 451 jsdom files barely overlap: this job's own
      // CI log reads 534.5s of summed file time against a 521.8s run (1.02x). The workers
      // are waiting on the main process for transforms, not on a core, so oversubscribing
      // recovers the wall. A/B/A/B on a 4-vCPU box, same commit, 714/714 green in every
      // cell: default 371/370s against 323/327s at 6 (-12.3%). `maxWorkers` is per project
      // and `splitByDom` shares this block, so `dom` and `node` both take it — they must
      // agree, or vitest throws on two projects with one `sequence.groupOrder`. Pinned by
      // `src/test/vitest-max-workers.test.ts` (#10009).
      maxWorkers: 6,
      setupFiles: ["./src/test/setup.ts"],
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});

config.test = {
  ...config.test,
  // Vitest reads the VM recycle threshold from the root, not the six-worker
  // projects. Leave room on a 15 GB runner for transforms and coverage (#15731).
  vmMemoryLimit: "1500MB",
  sequence: {
    ...config.test?.sequence,
    sequencer: BalancedShardSequencer,
  },
};

export default config;
