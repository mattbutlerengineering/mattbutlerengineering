import { vi } from "vitest";

// Global mock for @mbe/sentry/node — avoids loading @sentry/node (~250ms/file)
// across every isolated Fastify test; matches services/reservations/vitest.setup.ts.
vi.mock("@mbe/sentry/node", () => ({
  sentryFastifyPlugin: vi.fn(),
  captureRequestError: vi.fn(),
  captureHandledError: vi.fn(),
}));
