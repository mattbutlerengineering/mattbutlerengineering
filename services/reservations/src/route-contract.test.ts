import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type * as Bootstrap from "@mbe/service-bootstrap";
import type { RouteCollector } from "@mbe/service-bootstrap";
import { venueScopeOf } from "./routes/venue-scope.js";

// Route contract (ADR-068): schema, auth and rate limit on every route. The
// collector is installed on the app createServiceApp returns, before the
// service registers its routes. A `venueScoped` handler counts as authenticated:
// it runs the ADR-020 access decision itself.
const holder = vi.hoisted(() => ({ collector: undefined as RouteCollector | undefined }));

vi.mock("@mbe/service-bootstrap", async (importOriginal) => {
  const actual = await importOriginal<typeof Bootstrap>();
  return {
    ...actual,
    createServiceApp: async (...args: Parameters<typeof actual.createServiceApp>) => {
      const app = await actual.createServiceApp(...args);
      holder.collector = actual.installRouteCollector(app, {
        isAuthenticated: (route) => venueScopeOf(route.handler) !== null,
      });
      return app;
    },
  };
});

vi.mock("./services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({ createRemoteJWKSet: vi.fn(() => "mock-jwks"), jwtVerify: vi.fn() }));

import { assertProblemResponses, assertRouteContract } from "@mbe/service-bootstrap";
import { buildApp } from "./app.js";

describe("reservations route contract (ADR-068)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    vi.stubEnv("AUTH_AUTHORITY", "https://test.auth0.com");
    vi.stubEnv("AUTH_AUDIENCE", "https://api.example.com");
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it("every route declares schema, auth and a rate limit, or is allowlisted", () => {
    assertRouteContract(
      holder.collector ?? { routes: [], errorResponses: [] },
      new URL("./route-contract-allowlist.json", import.meta.url)
    );
  });

  it("error responses are problem-details bodies (404 and 401 probes)", async () => {
    await app.inject({ method: "GET", url: "/no-such-route" });
    const probe = await app.inject({ method: "GET", url: "/api/v1/venues" });
    // A renamed probe route would fall to an absorbed 404 and leave the 401 path unchecked.
    expect(probe.statusCode).toBe(401);
    assertProblemResponses(holder.collector ?? { routes: [], errorResponses: [] });
  });
});
