import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { buildApp } from "../app.js";
import { compileDeferredSchemas } from "@mbe/service-bootstrap/testing";

/**
 * The one place every route schema is compiled (#10190).
 *
 * `shared-schema-compilers.ts` defers each route's Ajv validator and
 * fast-json-stringify serializer to the first request that reaches it, so the
 * other test files stop compiling ~600 schemas each to exercise one route. The
 * price is that `app.ready()` no longer reports a schema that cannot compile.
 * This test restores that report: it builds the real app and forces every
 * deferred compile, so a broken schema on a route no test requests still turns
 * the suite red, naming the route.
 */
describe("every route schema compiles", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it("builds a validator and a serializer for every schema the app registered", () => {
    const compiled = compileDeferredSchemas();

    // One deferred compile per distinct route schema part. The floor is the
    // route count, not the exact figure, so adding a route never breaks this;
    // it only has to prove the deferred list was not empty.
    const routes = app.venueScopes.size;
    expect(routes).toBeGreaterThan(100);
    expect(compiled).toBeGreaterThan(routes);
  });
});
