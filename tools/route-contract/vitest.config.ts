import { defineVitestConfig } from "@mbe/config/vitest/node";

export default defineVitestConfig({
  globals: false,
  include: ["src/**/*.test.ts"],
  coverage: {
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.test.ts", "src/**/*.d.ts"],
    thresholds: {
      lines: 80,
      branches: 70,
      functions: 80,
      statements: 80,
    },
  },
  // Single warm worker with `isolate: false` lets `fastify-owners.test.ts` and
  // `route-contract.test.ts` share one 6-app Fastify boot via
  // `acquireSharedFastifyOwners()` instead of booting all 3 services × 2
  // NODE_ENV phases twice across competing forks (eliminating ~50% of CPU and
  // contention in CI's `Test (Node 22, rest)` leg). Pure pre-built workspace
  // libraries that register zero Fastify routes stay external so Vite does not
  // re-transform them on both `vi.resetModules()` phases. Pinned leak-free by
  // `scripts/__tests__/vitest-node-isolate-safety.test.mjs`.
  extend: {
    test: {
      isolate: false,
      maxWorkers: 1,
      testTimeout: 30_000,
      hookTimeout: 30_000,
      env: {
        MANAGE_TOKEN_SECRET: "test-manage-token-secret",
        UNSUBSCRIBE_TOKEN_SECRET: "test-unsubscribe-token-secret",
        DEMO_SESSION_SECRET: "test-demo-session-secret",
        STRIPE_SECRET_KEY: "sk_test_placeholder",
        STRIPE_WEBHOOK_SECRET: "whsec_test_placeholder",
        PUBLIC_API_BASE_URL: "https://api.test.invalid",
      },
      server: {
        deps: {
          external: [
            /^@mbe\/types($|\/)/,
            /\/packages\/types\/dist\//,
            /^@mbe\/availability($|\/)/,
            /\/packages\/availability\/dist\//,
            /^@mbe\/cancellation-policy($|\/)/,
            /\/packages\/cancellation-policy\/dist\//,
          ],
        },
      },
    },
  },
});
