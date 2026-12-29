import security from "eslint-plugin-security";
import baseConfig from "./base.js";

export default [
  ...baseConfig,
  {
    plugins: { security },
    rules: {
      // Curated subset of eslint-plugin-security (issue #3410). The full `recommended`
      // preset was measured at 404 hits, dominated by `detect-object-injection` noise
      // (321 hits, explicit non-goal — high false-positive rate by reputation and by
      // inspection). Only the three high-signal rules below are wired; every hit in the
      // node tier was triaged and either fixed (a genuine ReDoS) or suppressed inline
      // with a justification comment (false positives from `safe-regex`'s blunt
      // "star height" heuristic, or repo-controlled/PR-reviewed pattern sources).
      "security/detect-unsafe-regex": "error",
      "security/detect-non-literal-regexp": "error",
      "security/detect-possible-timing-attacks": "error",
      // Measured 2026-12-18 across every node-tier package: zero hits each, so they
      // block regressions at no cost. `detect-non-literal-fs-filename` is left out
      // (174 hits, mostly repo-controlled paths: the same noise class as
      // `detect-object-injection`).
      "security/detect-eval-with-expression": "error",
      "security/detect-new-buffer": "error",
      "security/detect-buffer-noassert": "error",
      "security/detect-child-process": "error",
      "security/detect-disable-mustache-escape": "error",
      "security/detect-no-csrf-before-method-override": "error",
      "security/detect-pseudoRandomBytes": "error",
      "security/detect-non-literal-require": "error",
      // Module boundary enforcement — block frontend-only packages and entrypoints in backend services
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@mattbutlerengineering/rialto", "@mattbutlerengineering/rialto/*"],
              message: "Frontend-only package. Cannot import in backend services.",
            },
            {
              group: ["@mbe/api-client", "@mbe/api-client/*"],
              message: "Frontend-only package. Cannot import in backend services.",
            },
            {
              group: ["@mbe/auth/react"],
              message: "Frontend entrypoint. Use @mbe/auth/fastify in backend services.",
            },
            {
              group: ["@mbe/sentry/react"],
              message: "Frontend entrypoint. Use @mbe/sentry/node in backend services.",
            },
          ],
        },
      ],
    },
  },
  // Trojan Source guard for production code. Tests are exempt: the tool-definition
  // sanitizer test embeds bidi control characters on purpose.
  {
    files: ["**/src/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.spec.ts", "**/__tests__/**"],
    plugins: { security },
    rules: { "security/detect-bidi-characters": "error" },
  },
  // Service layer enforcement — routes must not import database directly (go through service layer).
  // Health routes are exempt since they need direct DB access for connectivity checks.
  {
    files: ["**/routes/**/*.ts"],
    ignores: [
      "**/routes/health.ts",
      "**/routes/health.test.ts",
      "**/routes/ready.ts",
      "**/routes/ready.test.ts",
      "**/routes/**/*.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@mattbutlerengineering/rialto", "@mattbutlerengineering/rialto/*"],
              message: "Frontend-only package. Cannot import in backend services.",
            },
            {
              group: ["@mbe/api-client", "@mbe/api-client/*"],
              message: "Frontend-only package. Cannot import in backend services.",
            },
            {
              group: ["@mbe/auth/react"],
              message: "Frontend entrypoint. Use @mbe/auth/fastify in backend services.",
            },
            {
              group: ["@mbe/sentry/react"],
              message: "Frontend entrypoint. Use @mbe/sentry/node in backend services.",
            },
            {
              group: ["**/services/database", "**/services/database.js"],
              message:
                "Routes must not import database directly. Use the service layer instead (e.g., userService, reservationService).",
            },
            {
              group: ["@prisma/client", "@prisma/client/*"],
              message: "Routes must not import Prisma directly. Use the service layer instead.",
            },
          ],
        },
      ],
    },
  },
  // Type-checked promise safety, backend production code + node-tier tests.
  // Fastify swallows unawaited promises in handlers/hooks, so floating/misused
  // promises fail silently at runtime; an unawaited promise in a test is
  // usually a real bug too (an assertion that never runs). `projectService`
  // discovers each package's tsconfig — every node-tier consumer's tsconfig
  // *except* agent-core's already includes tests, so this covers all of them
  // directly (issue #3412; originally src-only per #3402). agent-core's
  // tsconfig.json excludes *.test.ts (kept out of its `tsc` build/typecheck)
  // — its own eslint.config.js layers a package-specific override that
  // redirects its test files to a lint-only tsconfig.eslint.json instead.
  // Measured 2026-07-12 (issue #3402): 6 violations across all node-tier
  // consumers, no lint wall-time increase vs. the non-type-checked baseline.
  {
    files: ["**/src/**/*.ts"],
    ignores: ["**/generated/**"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  // Type-checked, autofixable — flags `as X` / `!` / `<X>` assertions that
  // don't narrow the type. Kept src-only (unlike the promise rules above):
  // measured 2026-07-20 (issue #3411) against production code only; widening
  // to node-tier tests is a separate, unmeasured change.
  {
    files: ["**/src/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.spec.ts", "**/generated/**"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
    },
  },
  // #14121: a setTimeout() blind sleep >=100ms in an integration test almost
  // always means "wait for some real async condition of unknown duration" (a
  // lock queue, a worker, a webhook) rather than "wait exactly this long" —
  // poll for the condition instead, as venue-share-lock.integration.test.ts's
  // untilBlocked() does. Scoped to *.integration.test.ts: unit tests
  // legitimately use fake timers, and a short real polling tick (the same
  // idiom this rule wants) uses a named constant, not a literal, so it is
  // never flagged.
  {
    files: ["**/*.integration.test.ts"],
    rules: {
      "mbe-local/no-fixed-sleep-in-integration-test": "error",
    },
  },
  // problem-details.test.ts and users-edge-cases.test.ts set process.env.AUTH_AUTHORITY/
  // AUTH_AUDIENCE in beforeAll with no afterAll cleanup — harmless under vitest's default
  // per-file isolation, but it would leak into the next test file the moment isolate:false
  // is set for this package (as it already is for services/reservations and services/agent).
  // `files` here is deliberately broad ("**/*.test.ts", not a services/users/-prefixed
  // path): this preset is consumed from each package's own eslint.config.js, which sets
  // ESLint's basePath to that package's own directory, so a repo-relative prefix glob
  // never matches there (confirmed empirically: it never fires under `pnpm lint` from
  // inside a package, only under a flattened `eslint --rule` override that bypasses
  // `files` scoping entirely). The rule scopes itself to services/users on the absolute
  // context.filename instead, the same way no-fixed-sleep-in-integration-test above scopes
  // on a filename suffix rather than a `files` glob.
  {
    files: ["**/*.test.ts"],
    rules: {
      "mbe-local/no-unrestored-env-mutation": "error",
    },
  },
];
