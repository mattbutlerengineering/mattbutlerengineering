import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Regression coverage for #5469 (Sentry: "Cannot read properties of
 * undefined (reading 'getTracingHelper')" in reservations-api).
 *
 * `@mbe/database`'s `createDatabase()` registers its pg-pool/Prisma
 * `shutdown()` via `process.on("beforeExit", ...)`, but `startServiceServer`
 * (`@mbe/service-bootstrap`) always calls `process.exit(0)` at the end of its
 * SIGTERM/SIGINT handler — `beforeExit` never fires once `process.exit()` is
 * called, so the pg pool was never disconnected on a graceful shutdown. Every
 * rolling redeploy therefore tore the pool down by abrupt process
 * termination instead of Prisma's own graceful disconnect. `buildApp()` must
 * wire `db.shutdown()` into fastify's own `onClose` lifecycle — the same
 * mechanism already used for `lapsedGuestMonitor`/`jobWorker` — so it runs
 * deterministically after in-flight requests drain.
 */
vi.mock("./services/database.js", async () => {
  const { createMockDatabaseModule } = await import("@mbe/database/testing");
  return createMockDatabaseModule();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

const { db, prisma } = await import("./services/database.js");
const { buildApp } = await import("./app.js");

describe("buildApp() shutdown wiring (#5469)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ "?column?": 1 }]);
  });

  afterEach(async () => {
    if (app) await app.close().catch(() => undefined);
    app = undefined;
    process.env = ORIGINAL_ENV;
  });

  it("calls db.shutdown() when the app closes", async () => {
    app = await buildApp({ logger: false });
    await app.ready();

    expect(db.shutdown).not.toHaveBeenCalled();

    await app.close();
    app = undefined;

    expect(db.shutdown).toHaveBeenCalledTimes(1);
  });

  // Shared health/ready behaviour is covered once in @mbe/service-bootstrap;
  // this pins the paths reservations answers on (#6373). One app instance
  // serves all three URLs instead of paying buildApp()'s plugin-registration
  // cost per URL — none of these mutate state or close the app, so sharing
  // is safe. Env vars are set directly here (not inherited from the outer
  // beforeEach) because beforeAll runs before any ancestor's beforeEach.
  describe("shared health response", () => {
    let healthApp: FastifyInstance;

    beforeAll(async () => {
      process.env = { ...ORIGINAL_ENV };
      process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
      process.env.AUTH_AUDIENCE = "https://api.example.com";
      process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
      healthApp = await buildApp({ logger: false });
      await healthApp.ready();
    });

    afterAll(async () => {
      await healthApp.close();
    });

    it.each(["/health", "/api/health", "/api/v1/reservations/health"])(
      "serves the shared health response on %s",
      async (url) => {
        const res = await healthApp.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body)).toMatchObject({ version: "unknown" });
      }
    );
  });
});
