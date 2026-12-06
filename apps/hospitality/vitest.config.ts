import { resolve } from "path";
import { defineVitestConfig } from "@mbe/config/vitest/react";
import thresholds from "./.coverage-thresholds.json" with { type: "json" };

export default defineVitestConfig({
  include: [
    "src/**/*.test.{ts,tsx}",
    "scripts/**/*.test.mjs",
    "vite.manualChunks.test.ts",
    "e2e/fixtures/**/*.test.ts",
    "e2e/journeys/**/*.test.ts",
    "e2e/workflow-coverage.test.ts",
    "e2e/ui-quality-invite-mock.test.ts",
    "e2e/launch-demo/**/*.test.ts",
  ],
  // Everything else runs under node with no setup file (#10158). A new `.test.ts` that
  // needs the DOM, the i18n runtime or the jest-dom matchers fails there ("document is
  // not defined"): name it here, or follow the component and hook conventions below.
  domInclude: [
    "src/**/*.test.tsx",
    "src/hooks/**/*.test.ts",
    "src/**/use*.test.ts",
    "src/constants/auth.test.ts",
    "src/pages/timeline-focus.test.ts",
    "src/lib/arrival-chime.test.ts",
    "src/lib/describe-api-error.test.ts",
    "src/lib/logo-palette-canvas.test.ts",
    "src/components/timeline/seat-guest.test.ts",
    "src/components/booking-widget/formatDepositCancellationTerms.test.ts",
    "src/utils/ics.test.ts",
  ],
  // jsdom is built once per test file: 390 builds in the dom project, `environment` 25% of
  // tracked time and ~955ms of spawn + environment per file by vitest's own `Isolate` advice —
  // the largest single task in CI (`Test (Node 22, hospitality)`, 462s of a 503s job).
  // vmThreads builds jsdom once per worker and keeps per-file isolation: 216.63s -> 102.81s
  // measured on 4 cores, 390 files / 5466 tests (#10009).
  domPool: "vmThreads",
  // The six files that cannot run in a VM window, each for a reason that is the file's
  // subject rather than an accident of the pool. They keep the default pool in the
  // `dom-default-pool` project with every assertion unchanged; the other 384 are pooled.
  //
  // `location` stubs (#11073's class): inside a vmThreads VM window `location` is a
  // non-configurable accessor and `location.reload` is own, non-configurable and
  // non-writable (WebIDL `[LegacyUnforgeable]`), so `defineProperty`, assignment and
  // `vi.spyOn` all throw `Cannot redefine property: location`.
  //
  // Time-zone pins: `withTimeZone()` (#11082) assigns `process.env.TZ`, and Node's
  // re-read of it does NOT reach a VM context's `Date`/`Intl` intrinsics — measured, in a
  // VM context `process.env.TZ` reads back as the new zone while
  // `Intl.DateTimeFormat().resolvedOptions().timeZone` stays `UTC`. A file whose
  // assertions depend on a non-UTC zone therefore cannot be pooled at all; it is not a
  // leak to be scoped. (The other six `withTimeZone()` callers pass pooled because they
  // mock the venue timezone and never read the device zone — #11082's mutation probe.)
  //
  // `AvailabilityPage.test.tsx` restores an overridden `window.matchMedia` by deleting the
  // property. The delete succeeds on the default pool, leaving `matchMedia` undefined,
  // which `useViewport` reads as "desktop"; it fails against the non-configurable own
  // property the file installs at module scope, so under the pool the phone stub survives
  // into every later test in the file and the calendar renders its agenda layout instead of
  // its grid. A save-and-restore helper (rialto's `src/test/match-media.ts` is the shape)
  // is the real fix and is a follow-up, not a pool change.
  //
  // `DashboardLayout.test.tsx` replaces the whole rialto module with a factory that lists
  // only the components it stubs. On the default pool that mock does not reach rialto's
  // transitive importers, so `ErrorRetryBanner` renders against the real `Alert`; in a VM
  // context it does reach them and the missing export throws `No "Alert" export is defined
  // on the "@mattbutlerengineering/rialto" mock`. The mock is incomplete either way — the
  // fix is `importOriginal` — so it is a follow-up too, not a pool change.
  //
  // Neither stub crosses files: each file gets its own VM context (measured — a global set
  // in one file is absent in the next, same worker), so excluding the files that fail
  // leaves no scheduling-order lottery in the pooled remainder.
  domPoolExclude: [
    "src/components/AuthConfigError.test.tsx",
    "src/components/booking-widget/ConfirmationView.test.tsx",
    "src/hooks/useDashboardStatsQuery.today.test.tsx",
    "src/pages/BriefingPage.test.tsx",
    "src/pages/AvailabilityPage.test.tsx",
    "src/components/DashboardLayout.test.tsx",
  ],
  coverage: {
    include: ["src/**/*.ts", "src/**/*.tsx"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/index.ts", "src/vite-env.d.ts"],
    thresholds,
  },
  extend: {
    resolve: {
      alias: {
        "@": resolve(__dirname, "./src"),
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
      setupFiles: ["./src/test/setup.ts"],
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});
