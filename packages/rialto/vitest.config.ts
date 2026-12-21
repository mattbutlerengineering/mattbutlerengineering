import { defineVitestConfig } from "@mbe/config/vitest/react";

export default defineVitestConfig({
  include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
  // Everything not named here runs under node with no setup file. This replaces an
  // `environmentMatchGlobs` entry that carved `scripts/**` out to node: vitest 5 has no
  // such option, so it was silently ignored and those files went back to jsdom
  // (scripts/__tests__/vitest-removed-options.test.mjs now fails on the dead option).
  // Component tests are `.test.tsx`; the DOM-needing `.test.ts` files are the hook and
  // `use*` tests plus the two named below. A `.test.ts` left out that needs the DOM
  // fails at once with "document is not defined" — name it here.
  domInclude: [
    "src/**/*.test.tsx",
    "src/hooks/**/*.test.ts",
    "src/**/use*.test.ts",
    "src/components/_ambient/ambient-canvas.test.ts",
    "src/utils/feedback.test.ts",
  ],
  // jsdom is built once per test file: 186 builds for 161-167s of worker time, 31-38%
  // of this suite's tracked time, the largest single cost in CI's `Test (Node 22, rest)`
  // leg. vmThreads builds it once per worker and keeps per-file isolation (#10009).
  domPool: "vmThreads",
  // ErrorBoundary.test.tsx stubs `window.location` to assert the refresh button calls
  // `reload()`. Inside a vmThreads VM window `location` is a non-configurable accessor
  // and `location.reload` is own, non-configurable and non-writable (WebIDL
  // `[LegacyUnforgeable]`), so `defineProperty`, assignment and `vi.spyOn` all throw.
  // It keeps the default pool and its assertion unchanged; everything else is pooled.
  domPoolExclude: ["src/components/ErrorBoundary/ErrorBoundary.test.tsx"],
  // Reuse workers across node-only files instead of spawning one per file.
  nodeIsolate: false,
  coverage: {
    include: ["src/**/*.{ts,tsx}"],
    exclude: [
      "src/**/*.test.{ts,tsx}",
      "src/**/index.ts",
      "src/test/**",
      "src/**/*.stories.{ts,tsx}",
      "src/showcase/**",
    ],
    thresholds: {
      lines: 70,
      branches: 55,
      functions: 70,
      statements: 70,
    },
  },
  extend: {
    css: {
      modules: {
        localsConvention: "camelCase",
      },
    },
    test: {
      globalSetup: ["./vitest.global-setup.ts"],
      setupFiles: ["./src/test/setup.ts"],
      // Vitest's default worker budget is `availableParallelism() - 1` = 3 on the 4-vCPU
      // runner, and at 3 this suite's pool waits rather than computes: its own CI log reads
      // `worker` 22% of 283.66s against `tests` 54%, in the `Test (Node 22, rest)` leg this
      // package's task is the longest member of. A/B/A/B on a 4-vCPU box, same commit, all
      // 342 files and 5,402 tests green in every cell: 122.88/120.71s at vitest's default 3
      // against 83.58/86.88s at 6, mean 121.80 -> 85.23s (-30.0%, 4/4 non-overlapping).
      // Measure it with `env -u VITEST_MAX_WORKERS`: `.claude/settings.json` sets that var to
      // 6 for every Claude session and it overrides the resolved config, so a "default" cell
      // run without it silently runs at 6. `maxWorkers` is per project and `splitByDom` shares
      // this block, so `dom`, `dom-default-pool` and `node` all take it — they must agree,
      // or vitest throws on two projects with one `sequence.groupOrder`. Pinned by
      // `src/test/vitest-max-workers.test.ts` (#10009).
      maxWorkers: 6,
      // 15s, not the 5s vitest default: slowest test measured warm is 3.405s
      // (scripts/all-artifacts.drift.test.ts, a full introspectComponents()
      // parse) — only 1.47x under the default. A pnpm-lock.yaml touch
      // cold-busts every turbo task and roughly doubles durations (the
      // mechanism that red main at #3588), putting it at ~6.8s — past the
      // default, which matches this package's observed flake under
      // full-parallel local runs. 15s clears the warm measurement 4.4x and
      // the cold-doubled estimate 2.2x, on the repo's established 15s tier
      // (gotchas.md; tools/cli and service route-test precedent).
      //
      // Raised 15s -> 60s when `test:coverage` began running this package in CI
      // (#6496): v8 instrumentation slows the scripts/*.test.ts suites (each a
      // full TS Compiler API parse) enough that 3-7 of them blew 15s under
      // full-parallel local runs, while all passed in isolation.
      testTimeout: 60000,
      // `beforeAll`/`beforeEach` hooks run under a SEPARATE budget
      // (`hookTimeout`, vitest default 10s) that `testTimeout` above never
      // covers. generate-registry.test.ts/generate-manifest.test.ts now cache
      // a single introspectComponents() call (a full TS Compiler API
      // program+typecheck) in `beforeAll` instead of re-running it per-test —
      // but under CI's real turbo-parallel contention (~50 concurrent test
      // tasks), even one such call measured hitting the unconfigured 10s
      // hookTimeout wall (nightly-compliance #4701/#4780/#4877/#4947/#4997/
      // #5052 — the prior fix in #4956 bumped testTimeout only, missing this
      // separate budget entirely). 30s matches the generous per-test override
      // already used for the subprocess-based drift test below.
      // Raised 30s -> 90s: the changeset-release PR (#12655) hit the 30s wall in
      // 5 straight CI runs on 2026-12-18 once rialto files changed and these
      // suites ran uncached, while the same tests pass in about 1s locally.
      hookTimeout: 90000,
      css: {
        modules: {
          classNameStrategy: "non-scoped",
        },
      },
    },
  },
});
