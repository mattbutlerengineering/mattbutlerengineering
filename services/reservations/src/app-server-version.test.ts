import { describe, it, expect, vi, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

// #13993: production logs the Postgres server version once at startup, without
// readiness waiting on the query.
vi.mock("./services/database.js", async () => {
  const { createMockDatabaseModule } = await import("@mbe/database/testing");
  return createMockDatabaseModule();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));

const { prisma } = await import("./services/database.js");
const { buildApp } = await import("./app.js");

describe("database server version on start (#13993)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    process.env = ORIGINAL_ENV;
  });

  it("asks once in production and does not wait for the answer", async () => {
    process.env = {
      ...ORIGINAL_ENV,
      NODE_ENV: "production",
      AUTH_AUTHORITY: "https://example.us.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      MANAGE_TOKEN_SECRET: "test-manage-token-secret",
      SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
    };
    delete process.env.REDIS_URL;
    // Never settles: readiness must not depend on it.
    vi.mocked(prisma.$queryRaw).mockReturnValue(new Promise(() => undefined) as never);

    app = await buildApp({ logger: false, seedDemoVenue: vi.fn().mockResolvedValue({ ok: true }) });
    await app.ready();

    const versionQueries = vi
      .mocked(prisma.$queryRaw)
      .mock.calls.filter(([query]) => String(query).includes("SHOW server_version"));
    expect(versionQueries).toHaveLength(1);
  });
});
