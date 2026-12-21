import { vi } from "vitest";
import type * as FastifyModule from "fastify";

// Global mock for @mbe/sentry/node — avoids loading @sentry/node (~250ms/file)
// across every isolated Fastify test; matches services/reservations/vitest.setup.ts.
vi.mock("@mbe/sentry/node", () => ({
  sentryFastifyPlugin: vi.fn(),
  captureRequestError: vi.fn(),
  captureHandledError: vi.fn(),
  captureUserFeedback: vi.fn(),
  isSentryActive: vi.fn(() => false),
}));

// Compile each route schema once per worker and defer compilation to first use
// (see @mbe/service-bootstrap/testing). `src/test/route-schemas-compile.test.ts`
// forces every deferred compile so broken route schemas still fail CI.
vi.mock("fastify", async (importOriginal) => {
  const actual = await importOriginal<typeof FastifyModule>();
  const { withSharedSchemaCompilers } = await import("@mbe/service-bootstrap/testing");
  const shared = Object.assign(
    (opts?: Parameters<typeof actual.default>[0]) =>
      actual.default(withSharedSchemaCompilers(opts)),
    actual.default
  );
  return { ...actual, default: shared, fastify: shared };
});
