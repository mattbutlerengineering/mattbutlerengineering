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
 * The one place every agent route schema is compiled.
 *
 * `vitest.setup.ts` defers each route's Ajv validator and fast-json-stringify
 * serializer to first request so every test file that calls `buildApp()` does
 * not compile every route schema up front. This test builds the real app and
 * forces every deferred compile so a broken schema on a route no test requests
 * still turns the suite red, naming the route.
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

    expect(compiled).toBeGreaterThan(20);
  });
});
