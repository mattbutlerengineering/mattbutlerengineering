import { defineVitestConfig } from "@mbe/config/vitest/node";

export default defineVitestConfig({
  globals: false,
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/index.ts"],
    thresholds: {
      lines: 90,
      branches: 80,
      functions: 90,
      statements: 90,
      // `lastServiceDateV2`'s lookback loop and fallback, and
      // `currentServiceDateV2`'s "neither today nor yesterday's overnight
      // service is open" branch, had zero test coverage despite the
      // package-wide thresholds above passing. Pinning this one small file
      // at 100% keeps a future untested branch here from being averaged
      // away by the rest of the package.
      "src/current-service-date.ts": {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
      // The legacy `Venue.operatingHours` normaliser's malformed-input paths (non-string
      // or >24h times, a non-array `overrides`/`windows`, a non-object override entry, a
      // repeated override date, an unsorted multi-window day) had zero test coverage
      // despite the package-wide thresholds above passing. Pinning this file keeps a
      // future untested branch here from being averaged away by the rest of the package.
      // Branches is 99, not 100: the version-1-lenient coercion's failure branch
      // (legacy-hours.ts:288) is unreachable under current invariants — in lenient mode a
      // day's unreadable time always closes that day (reader.unreadableDays), never fails
      // the venue (reader.problems), so `fromWeekdayKeyed` can't return `ok: false` once
      // its precondition (a weekday key present) already holds; a test can't drive a branch
      // the code can't take.
      "src/legacy-hours.ts": {
        lines: 100,
        branches: 99,
        functions: 100,
        statements: 100,
      },
      // freeCombinationsV2's table-closure branch (the auto-select combination
      // path's parallel to freeTablesV2's closure handling) had zero function
      // coverage despite the package-wide thresholds above passing: no test
      // called it, directly or via evaluateSlotTablesV2's fallback, on a
      // service day with any closure in day.closures. Pinning this file keeps
      // a future untested branch here from being averaged away by the rest of
      // the package; branches stays below the 80 global floor because this
      // file's closure/layer-stack logic carries many more defensive branches
      // than the package average.
      "src/resolve-day-v2.ts": {
        lines: 95,
        branches: 79,
        functions: 100,
        statements: 93,
      },
    },
  },
  extend: {
    test: {
      // Pure engine tests (0 mocks, 0 fake-timer/env leaks; pinned by
      // scripts/__tests__/vitest-node-isolate-safety.test.mjs). Keep default
      // worker count (CPU-bound property suites thrash at 6 workers on 4 vCPU)
      // and give 368-day V1-vs-V2 equality fixtures headroom under --coverage.
      isolate: false,
      testTimeout: 15000,
    },
  },
});
