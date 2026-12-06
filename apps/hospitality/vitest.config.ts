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
  // jsdom is built once per test file: 390 builds in the dom project, `environment` 22% of
  // tracked time and ~955ms of spawn + environment per file by vitest's own `Isolate`
  // advice. This task is the largest single one in CI (`Test (Node 22, hospitality)`, 462s
  // of a 503s job, `criticalShare` 0.45).
  //
  // vmThreads builds jsdom once per worker and keeps per-file isolation. Measured over the
  // whole `test:coverage` task on 4 cores, alternating arms on an otherwise idle box:
  // 262.61/262.94/254.25s on the default pool against 238.70/243.06/232.98s pooled, a
  // -9.1% median with no overlap between the arms. `environment` falls 22% -> 2%.
  //
  // The dom project alone measures -52.5% (216.63s -> 102.81s), but that is NOT what this
  // task saves: under v8 coverage the per-context cost shows up as `worker` 2% -> 22% and
  // eats most of the jsdom saving. The honest figure is the -9.1% above, which is
  // threshold-marginal (#10009).
  domPool: "vmThreads",
  // Every dom-project file that cannot run in a VM window, grouped by cause. They keep the
  // default pool in the `dom-default-pool` project with every assertion unchanged.
  // `dom-pool-compatibility.test.ts` fails if a pooled file grows one of these patterns,
  // so a new test does not get a baffling failure instead of a clear one.
  //
  // 1. Stubbing `window.location`. In a VM window `location` is a non-configurable
  //    accessor and `location.reload` is own, non-configurable and non-writable (WebIDL
  //    `[LegacyUnforgeable]`), so `defineProperty`, assignment and `vi.spyOn` all throw
  //    `Cannot redefine property: location`.
  //
  // 2. Pinning a zone with `withTimeZone()`. Node's re-read of `process.env.TZ` does not
  //    reach a VM context's `Date`/`Intl` intrinsics: measured, inside a VM context the
  //    variable reads back as the new zone while
  //    `Intl.DateTimeFormat().resolvedOptions().timeZone` stays `UTC`. The pin is inert
  //    there, so such a file cannot be pooled at all — this is not a leak to be scoped
  //    (#11082). Two of these assert on the zone and fail; the rest mock the venue
  //    timezone and would pass while silently running in UTC, which is why the rule bars
  //    the pin rather than the failure.
  //
  // 3. Restoring an overridden `window` property by deleting it. A delete only restores
  //    what the property shadowed, and against a non-configurable own property it fails
  //    outright: `AvailabilityPage.test.tsx` installs `matchMedia` at module scope with
  //    `Object.defineProperty`, so under the pool its per-block phone stub survives into
  //    every later test in the file and the calendar renders its agenda layout instead of
  //    its grid. The others restore to "no `matchMedia`", which `useViewport` reads as
  //    desktop — it works, but only by accident of what the delete reveals.
  //
  // 4. `DashboardLayout.test.tsx` replaces the whole rialto module with a factory listing
  //    only the components it stubs. On the default pool that mock does not reach rialto's
  //    transitive importers, so `ErrorRetryBanner` renders against the real `Alert`; in a
  //    VM context it does, and the missing export throws. No pattern detects this, so it
  //    is listed on its own.
  //
  // 3 and 4 are incomplete tests rather than pool limits, and are follow-ups. No stub here
  // crosses files — each file gets its own VM context, as measured — so excluding them
  // leaves no scheduling-order dependency in the pooled remainder.
  domPoolExclude: [
    // 1. window.location stubs
    "src/components/AuthConfigError.test.tsx",
    "src/components/booking-widget/ConfirmationView.test.tsx",
    // 2. withTimeZone() zone pins
    "src/components/booking-widget/BookingWidget.test.tsx",
    "src/components/reservations/reservation-forms.venueClock.test.tsx",
    "src/components/reservations/staff-past-midnight.test.tsx",
    "src/components/timeline/TimelineGrid.nowLinePastMidnight.test.tsx",
    "src/components/timeline/TimelineGrid.pastMidnight.test.tsx",
    "src/components/timeline/TimelineGrid.venueClock.test.tsx",
    "src/hooks/useDashboardStatsQuery.today.test.tsx",
    "src/pages/BriefingPage.test.tsx",
    // 3. restore-by-delete of a window property
    "src/components/availability/AvailabilityCalendar.test.tsx",
    "src/components/availability/AvailabilityDayDrawer.test.tsx",
    "src/components/availability/AvailabilityDayEditor.test.tsx",
    "src/pages/AvailabilityPage.regularWeek.test.tsx",
    "src/pages/AvailabilityPage.test.tsx",
    // 4. incomplete whole-module mock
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
