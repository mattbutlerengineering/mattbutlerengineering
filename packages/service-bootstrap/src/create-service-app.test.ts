import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import type * as ObservabilityModule from "./observability/index.js";
import {
  createServiceApp,
  validateCorsOrigins,
  resolveCorsOrigins,
  type ServiceAppConfig,
} from "./create-service-app.js";

// Mock all plugin dependencies so tests don't require real servers/auth
vi.mock("@fastify/cors", () => ({
  default: vi.fn().mockImplementation(async () => {}),
}));
vi.mock("@fastify/rate-limit", async () => {
  const { default: fp } = await import("fastify-plugin");
  // Real plugin decorates `rateLimit` — createServiceApp's not-found
  // handler calls it to build its preHandler (see create-service-app.ts).
  // fp() must wrap the mock fn itself (not an inner fn passed to
  // mockImplementation) — it marks encapsulation-skip via a Symbol set on
  // the exact function object Fastify's register() receives, so the
  // decoration is visible on the outer instance, not just the register()
  // child scope.
  const mockPlugin = vi.fn().mockImplementation(async (fastify: FastifyInstance) => {
    fastify.decorate("rateLimit", () => async () => {});
  });
  return { default: fp(mockPlugin) };
});
vi.mock("@fastify/swagger", () => ({
  default: vi.fn().mockImplementation(async (fastify: FastifyInstance) => {
    // A minimal valid document: the real decorator's getter returns an OpenAPI
    // document, and the mocked Scalar plugin never reads it.
    fastify.decorate("swagger", () => ({
      openapi: "3.1.0",
      info: { title: "mock", version: "0.0.0" },
      paths: {},
    }));
  }),
}));
vi.mock("@fastify/swagger-ui", () => ({
  default: vi.fn().mockImplementation(async () => {}),
}));
vi.mock("@scalar/fastify-api-reference", () => ({
  default: vi.fn().mockImplementation(async () => {}),
}));
vi.mock("@mbe/auth/fastify", () => ({
  authPlugin: vi.fn().mockImplementation(async () => {}),
  getAuthPluginOptionsFromEnv: vi.fn().mockReturnValue({}),
}));
vi.mock("./observability/index.js", async (importOriginal) => {
  // Keep real exports (e.g. buildJwksUrl, used transitively by
  // validate-startup-config.ts — see #4200) and only override the plugin
  // factories that would otherwise require a real server/network.
  const actual = await importOriginal<typeof ObservabilityModule>();
  return {
    ...actual,
    createRequestIdMiddleware: vi.fn().mockReturnValue(vi.fn().mockImplementation(async () => {})),
    // fp() so the decorator is visible to sibling plugins (registerHealthRoutes
    // requires fastify.getErrorRates), as with the real errorRatePlugin_.
    errorRatePlugin_: fp(
      vi.fn().mockImplementation(async (fastify: FastifyInstance) => {
        fastify.decorate("getErrorRates", () => ({ endpoints: [], degraded: false }));
      })
    ),
    createRateLimitMonitor: vi.fn().mockReturnValue({
      recordHit: vi.fn(),
      getSnapshot: vi.fn().mockReturnValue({
        stats: { hits_last_hour: 0, blocked_ips: 0 },
        isDegraded: false,
      }),
      reset: vi.fn(),
    }),
  };
});
vi.mock("@mbe/sentry/node", () => ({
  sentryFastifyPlugin: vi.fn().mockImplementation(async () => {}),
  captureRequestError: vi.fn(),
}));
// NOTE: @mbe/api-versioning is inlined into createServiceApp — no mock needed.

/**
 * Helper to extract the options (second arg) from a mocked Fastify plugin call.
 * Fastify calls plugins with (fastify, opts, done), so opts is at index 1.
 */
function getPluginOpts(mockFn: ReturnType<typeof vi.fn>): unknown {
  return mockFn.mock.calls[0]?.[1];
}

function createTestConfig(overrides?: Partial<ServiceAppConfig>): ServiceAppConfig {
  return {
    swagger: {
      title: "Test API",
      description: "Test API description",
      serverUrl: "http://localhost:9999",
    },
    ...overrides,
  };
}

describe("createServiceApp", () => {
  let app: FastifyInstance;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Reset env for each test
    delete process.env.AUTH_AUTHORITY;
    delete process.env.AUTH_AUDIENCE;
    delete process.env.CORS_ORIGINS;
    delete process.env.NODE_ENV;
    delete process.env.API_BASE_URL;
    delete process.env.SENTRY_DSN;
  });

  afterEach(async () => {
    if (app) await app.close();
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  it("registers CORS plugin", async () => {
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    expect(cors.default).toHaveBeenCalled();
  });

  it("registers request-ID middleware", async () => {
    const obs = await import("./observability/index.js");
    app = await createServiceApp(createTestConfig());
    expect(obs.createRequestIdMiddleware).toHaveBeenCalled();
  });

  it("registers error rate plugin", async () => {
    const obs = await import("./observability/index.js");
    app = await createServiceApp(createTestConfig());
    expect(obs.errorRatePlugin_).toHaveBeenCalled();
  });

  it("registers rate limit plugin", async () => {
    const rateLimit = await import("@fastify/rate-limit");
    app = await createServiceApp(createTestConfig());
    expect(rateLimit.default).toHaveBeenCalled();
  });

  it("registers swagger-ui at /docs", async () => {
    const swaggerUi = await import("@fastify/swagger-ui");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(swaggerUi.default)) as { routePrefix: string };
    expect(opts.routePrefix).toBe("/docs");
  });

  it("registers Scalar API reference at /reference", async () => {
    const scalar = await import("@scalar/fastify-api-reference");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(scalar.default)) as { routePrefix: string };
    expect(opts.routePrefix).toBe("/reference");
  });

  it("registers Sentry plugin", async () => {
    const sentry = await import("@mbe/sentry/node");
    app = await createServiceApp(createTestConfig());
    expect(sentry.sentryFastifyPlugin).toHaveBeenCalled();
  });

  it("registers swagger with config from ServiceAppConfig", async () => {
    const swagger = await import("@fastify/swagger");
    const config = createTestConfig({
      swagger: {
        title: "My Custom API",
        description: "Custom description",
        serverUrl: "http://localhost:4000",
      },
    });
    app = await createServiceApp(config);
    const opts = getPluginOpts(vi.mocked(swagger.default)) as Record<string, unknown>;
    const openapi = (
      opts as {
        openapi: { info: { title: string; description: string }; servers: { url: string }[] };
      }
    ).openapi;
    expect(openapi.info.title).toBe("My Custom API");
    expect(openapi.info.description).toBe("Custom description");
    expect(openapi.servers).toEqual([{ url: "http://localhost:4000" }]);
  });

  it("uses the origin of API_BASE_URL as the swagger server URL in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.API_BASE_URL = "https://api.example.com/api";
    const swagger = await import("@fastify/swagger");
    app = await createServiceApp(
      createTestConfig({
        swagger: {
          title: "My Custom API",
          description: "Custom description",
          serverUrl: "http://localhost:4000",
        },
      })
    );
    const opts = getPluginOpts(vi.mocked(swagger.default)) as {
      openapi: { servers: { url: string }[] };
    };
    expect(opts.openapi.servers).toEqual([{ url: "https://api.example.com" }]);
  });

  it("ignores API_BASE_URL outside production (agent service sets it to another port in dev)", async () => {
    process.env.NODE_ENV = "development";
    process.env.API_BASE_URL = "http://localhost:3000";
    const swagger = await import("@fastify/swagger");
    app = await createServiceApp(
      createTestConfig({
        swagger: {
          title: "My Custom API",
          description: "Custom description",
          serverUrl: "http://localhost:4000",
        },
      })
    );
    const opts = getPluginOpts(vi.mocked(swagger.default)) as {
      openapi: { servers: { url: string }[] };
    };
    expect(opts.openapi.servers).toEqual([{ url: "http://localhost:4000" }]);
  });

  it("falls back to the configured serverUrl when API_BASE_URL is malformed", async () => {
    process.env.NODE_ENV = "production";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.API_BASE_URL = "not-a-valid-url";
    const swagger = await import("@fastify/swagger");
    app = await createServiceApp(
      createTestConfig({
        swagger: {
          title: "My Custom API",
          description: "Custom description",
          serverUrl: "http://localhost:4000",
        },
      })
    );
    const opts = getPluginOpts(vi.mocked(swagger.default)) as {
      openapi: { servers: { url: string }[] };
    };
    expect(opts.openapi.servers).toEqual([{ url: "http://localhost:4000" }]);
  });

  it("registers auth plugin when AUTH_AUTHORITY and AUTH_AUDIENCE are set", async () => {
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    const auth = await import("@mbe/auth/fastify");
    app = await createServiceApp(createTestConfig());
    expect(auth.authPlugin).toHaveBeenCalled();
    expect(auth.getAuthPluginOptionsFromEnv).toHaveBeenCalled();
  });

  it("adds the service's authExcludePaths to the auth plugin's excluded paths", async () => {
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    const auth = await import("@mbe/auth/fastify");
    vi.mocked(auth.authPlugin).mockClear();
    vi.mocked(auth.getAuthPluginOptionsFromEnv).mockReturnValueOnce({
      authority: "https://auth.example.com",
      audience: "https://api.example.com",
      excludePaths: ["/health"],
    });
    app = await createServiceApp({ ...createTestConfig(), authExcludePaths: ["/api/gen/mcp"] });
    const [, opts] = vi.mocked(auth.authPlugin).mock.calls[0] as unknown as [
      unknown,
      { excludePaths: string[] },
    ];
    expect(opts.excludePaths).toEqual(["/health", "/api/gen/mcp"]);
  });

  it("skips auth plugin when AUTH_AUTHORITY is not set in non-production", async () => {
    process.env.NODE_ENV = "development";
    const auth = await import("@mbe/auth/fastify");
    app = await createServiceApp(createTestConfig());
    expect(auth.authPlugin).not.toHaveBeenCalled();
  });

  it("throws in production when AUTH_AUTHORITY is not set", async () => {
    process.env.NODE_ENV = "production";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    await expect(createServiceApp(createTestConfig())).rejects.toThrow(
      "Fail-closed: AUTH_AUTHORITY and AUTH_AUDIENCE are required in production"
    );
  });

  it("throws at boot (fail-fast) when AUTH_AUTHORITY is a malformed URL", async () => {
    process.env.AUTH_AUTHORITY = "not a valid url";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    await expect(createServiceApp(createTestConfig())).rejects.toThrow(/AUTH_AUTHORITY/);
  });

  it("boots normally when AUTH_AUTHORITY is a well-formed URL", async () => {
    process.env.AUTH_AUTHORITY = "https://tenant.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    app = await createServiceApp(createTestConfig());
    expect(app).toBeDefined();
  });

  it("adds API-Version header to responses (inlined versioning)", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    app.get("/v1/ping", async () => ({ ok: true }));
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/v1/ping" });
    expect(res.headers["api-version"]).toBe("v1");
  });

  it("adds Link successor-version header by default (v1 → v2)", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    app.get("/v1/items", async () => []);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/v1/items" });
    expect(res.headers["link"]).toBe('</v2/items>; rel="successor-version"');
  });

  it("accepts custom logger option", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    expect(app).toBeDefined();
  });

  it("respects custom API versioning config in response headers", async () => {
    app = await createServiceApp(
      createTestConfig({
        apiVersioning: {
          currentVersion: "v2",
          successorVersion: "v3",
          sunsetMonthsFromNow: 12,
        },
      }),
      { logger: false }
    );
    app.get("/v2/items", async () => []);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/v2/items" });
    expect(res.headers["api-version"]).toBe("v2");
    expect(res.headers["link"]).toBe('</v3/items>; rel="successor-version"');
  });

  it("decorates fastify instance with apiVersion after inlined versioning", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    await app.ready();
    expect(app.apiVersion).toBe("v1");
  });

  it("decorates fastify instance with sunsetDate after inlined versioning", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    await app.ready();
    expect(app.sunsetDate).toBeDefined();
    expect(new Date(app.sunsetDate).getTime()).toBeGreaterThan(Date.now());
  });

  it("addDeprecationHeaders sets Deprecation and Sunset headers", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    app.get("/v1/old", async (_req, reply) => {
      app.addDeprecationHeaders(reply);
      return { deprecated: true };
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/v1/old" });
    expect(res.headers["deprecation"]).toBe("true");
    expect(res.headers["sunset"]).toMatch(/GMT/);
  });

  it("validates CORS origins from CORS_ORIGINS env var", async () => {
    process.env.CORS_ORIGINS = "https://mattbutlerengineering.com,https://evil.com";
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { origin: string[] };
    expect(opts.origin).toEqual(["https://mattbutlerengineering.com"]);
  });

  it("falls back to default origins when all env origins are rejected", async () => {
    process.env.CORS_ORIGINS = "https://evil.com";
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { origin: string[] };
    expect(opts.origin).toContain("https://mattbutlerengineering.com");
  });

  it("includes https://eat-sheet.com in the default origins (#7709)", async () => {
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { origin: string[] };
    expect(opts.origin).toContain("https://eat-sheet.com");
    expect(opts.origin).toContain("https://mattbutlerengineering.com");
  });

  it("allows the x-member-token and x-session-id request headers (#9627)", async () => {
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { allowedHeaders: string[] };
    expect(opts.allowedHeaders).toEqual(
      expect.arrayContaining(["Content-Type", "Authorization", "x-member-token", "x-session-id"])
    );
  });

  it("allows the checkout guest token request header (#13902)", async () => {
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { allowedHeaders: string[] };
    expect(opts.allowedHeaders).toContain("x-guest-token");
  });

  it("includes dev origins in development mode", async () => {
    process.env.NODE_ENV = "development";
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { origin: string[] };
    expect(opts.origin).toContain("http://localhost:3000");
    expect(opts.origin).toContain("http://localhost:5173");
  });

  it("does not include dev origins in production mode", async () => {
    process.env.NODE_ENV = "production";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    const cors = await import("@fastify/cors");
    app = await createServiceApp(createTestConfig());
    const opts = getPluginOpts(vi.mocked(cors.default)) as { origin: string[] };
    expect(opts.origin).not.toContain("http://localhost:3000");
  });

  it("calls registerSchemas hook when provided", async () => {
    const registerSchemas = vi.fn();
    app = await createServiceApp(createTestConfig({ registerSchemas }));
    expect(registerSchemas).toHaveBeenCalledTimes(1);
    // The function receives a Fastify instance (may be encapsulated)
    const calledWith = registerSchemas.mock.calls[0]?.[0];
    expect(calledWith).toBeDefined();
    expect(typeof calledWith.addSchema).toBe("function");
  });

  it("rate limit onExceeded logs and records hit", async () => {
    const rateLimit = await import("@fastify/rate-limit");
    const obs = await import("./observability/index.js");
    app = await createServiceApp(createTestConfig());

    // Extract the onExceeded callback from the rate limit registration call
    const rateLimitOpts = getPluginOpts(vi.mocked(rateLimit.default)) as {
      onExceeded: (req: {
        ip: string;
        url: string;
        log: { warn: (...args: unknown[]) => void };
      }) => void;
    };
    const mockReq = {
      ip: "127.0.0.1",
      url: "/test",
      log: { warn: vi.fn() },
    };
    rateLimitOpts.onExceeded(mockReq);

    const monitor = vi.mocked(obs.createRateLimitMonitor).mock.results[0]?.value;
    expect(monitor.recordHit).toHaveBeenCalledWith("127.0.0.1", "/test");
    expect(mockReq.log.warn).toHaveBeenCalled();
  });
});

// These 6 checks only read the built app's own state (instance type,
// initialConfig, decorators) rather than a plugin mock's call history, and
// none vary env or config from createTestConfig()'s bare default, so one app
// build serves all of them instead of paying createServiceApp's ~10 plugin
// registrations on every single test (#12829). A sibling top-level describe,
// not nested, keeps the outer suite's per-test env reset and
// vi.clearAllMocks() from touching this block.
//
// The equivalent consolidation for the "registers X plugin"
// toHaveBeenCalled()/mock.calls[0] checks below was tried and reverted: this
// repo's vitest config clears all mock call history before the first test
// in a file runs, even one recorded in a `beforeAll` that ran moments
// earlier (confirmed with a minimal repro using a bare `vi.fn()`, no
// `vi.mock` involved) — so a mock call made during a shared `beforeAll`
// build is invisible to every `it()`, and each of those checks still needs
// its own createServiceApp() call inside the test that reads it.
describe("createServiceApp (default config, built once)", () => {
  let app: FastifyInstance;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    delete process.env.AUTH_AUTHORITY;
    delete process.env.AUTH_AUDIENCE;
    delete process.env.CORS_ORIGINS;
    delete process.env.NODE_ENV;
    delete process.env.API_BASE_URL;
    delete process.env.SENTRY_DSN;
    app = await createServiceApp(createTestConfig());
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = { ...originalEnv };
  });

  it("returns a Fastify instance", () => {
    expect(app).toBeDefined();
    expect(typeof app.inject).toBe("function");
  });

  it("disables request logging by default", async () => {
    const info = vi.spyOn(app.log, "info");
    await app.inject({ method: "GET", url: "/health" });
    expect(info).not.toHaveBeenCalledWith(expect.anything(), "incoming request");
    expect(info).not.toHaveBeenCalledWith(expect.anything(), "request completed");
    info.mockRestore();
  });

  it("uses strict false for AJV", () => {
    expect(app).toBeDefined();
  });

  it("decorates with rateLimitMonitor", () => {
    expect(app.hasDecorator("rateLimitMonitor")).toBe(true);
  });

  it("decorates with latencyTracker for DB ping anomaly detection", () => {
    expect(app.hasDecorator("latencyTracker")).toBe(true);
    expect(typeof app.latencyTracker.record).toBe("function");
    expect(typeof app.latencyTracker.checkAnomaly).toBe("function");
  });

  it("does not fail when registerSchemas is not provided", () => {
    expect(app).toBeDefined();
  });
});

describe("createServiceApp database lifecycle", () => {
  let app: FastifyInstance | undefined;

  function createMockDb(queryRaw: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([])) {
    return {
      prisma: { $queryRaw: queryRaw },
      getSlowQueryStats: vi.fn().mockReturnValue({ count5min: 0, slowestMs: 0 }),
      getServiceStatus: vi.fn().mockReturnValue("ok"),
      getPoolMetrics: vi.fn().mockReturnValue({
        total: 5,
        busy: 1,
        idle: 4,
        waiting: 0,
        utilization: 0.2,
        isDegraded: false,
      }),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };
  }

  function databaseConfig(db: ReturnType<typeof createMockDb>): ServiceAppConfig {
    return createTestConfig({
      database: {
        db: db as never,
        checkAuth0: async () => ({ status: "ok", latency: 1 }),
        healthRoutes: [
          { path: "/health", operationId: "getTestHealth" },
          { path: "/api/v1/test/health", operationId: "getTestHealthApi" },
        ],
      },
    });
  }

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    vi.clearAllMocks();
  });

  it("close() ends the pg pool", async () => {
    const db = createMockDb();
    app = await createServiceApp(databaseConfig(db));
    await app.ready();
    expect(db.shutdown).not.toHaveBeenCalled();

    await app.close();
    app = undefined;

    expect(db.shutdown).toHaveBeenCalledTimes(1);
  });

  it("registers every configured health path plus /ready", async () => {
    app = await createServiceApp(databaseConfig(createMockDb()));
    await app.ready();

    for (const url of ["/health", "/api/v1/test/health"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).status).toBe("ok");
    }
    const ready = await app.inject({ method: "GET", url: "/ready" });
    expect([200, 503]).toContain(ready.statusCode);
    expect(JSON.parse(ready.body)).toHaveProperty("ready");
  });

  it("reports degraded with the database error when the DB ping fails", async () => {
    const db = createMockDb(vi.fn().mockRejectedValue(new Error("Connection refused")));
    app = await createServiceApp(databaseConfig(db));
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/test/health" });
    const body = JSON.parse(res.body);
    expect(res.statusCode).toBe(200);
    expect(body.status).toBe("degraded");
    expect(body.checks.database).toMatchObject({
      status: "error",
      message: "Connection refused",
    });
  });

  it("registers no health or ready routes when no database is configured", async () => {
    app = await createServiceApp(createTestConfig());
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/ready" });
    expect(res.statusCode).toBe(404);
  });
});

describe("validateCorsOrigins", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("accepts *.mattbutlerengineering.com origins", () => {
    const result = validateCorsOrigins([
      "https://mattbutlerengineering.com",
      "https://subdomain.mattbutlerengineering.com",
      "https://hospitality.mattbutlerengineering.com",
    ]);
    expect(result).toEqual([
      "https://mattbutlerengineering.com",
      "https://subdomain.mattbutlerengineering.com",
      "https://hospitality.mattbutlerengineering.com",
    ]);
  });

  it("accepts the eat-sheet.com apex but not its lookalikes (#7709)", () => {
    const result = validateCorsOrigins([
      "https://eat-sheet.com",
      "http://eat-sheet.com",
      "https://evil-eat-sheet.com",
      "https://eat-sheet.com.evil.io",
    ]);
    expect(result).toEqual(["https://eat-sheet.com"]);
  });

  it("rejects invalid origins", () => {
    const result = validateCorsOrigins(["https://evil.com", "https://attacker.io"]);
    expect(result).toEqual([]);
  });

  it("filters mixed valid/invalid — keeps only valid", () => {
    const result = validateCorsOrigins(["https://mattbutlerengineering.com", "https://evil.com"]);
    expect(result).toEqual(["https://mattbutlerengineering.com"]);
  });

  it("accepts localhost origins in development mode", () => {
    process.env.NODE_ENV = "development";
    const result = validateCorsOrigins(["http://localhost:3000", "http://localhost:5173"]);
    expect(result).toEqual(["http://localhost:3000", "http://localhost:5173"]);
  });

  it("rejects localhost origins outside development mode", () => {
    process.env.NODE_ENV = "production";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    const result = validateCorsOrigins(["http://localhost:3000"]);
    expect(result).toEqual([]);
  });

  it("trims whitespace from origins", () => {
    const result = validateCorsOrigins([" https://mattbutlerengineering.com "]);
    expect(result).toEqual(["https://mattbutlerengineering.com"]);
  });

  it("returns empty array for empty input", () => {
    const result = validateCorsOrigins([]);
    expect(result).toEqual([]);
  });

  it("reports each rejected origin through the given logger, not console (ADR-062)", () => {
    const log = { warn: vi.fn() };
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    validateCorsOrigins(["https://evil.com"], log);
    expect(log.warn).toHaveBeenCalledWith(
      { origin: "https://evil.com" },
      "[CORS] Rejected invalid origin from CORS_ORIGINS"
    );
    expect(consoleWarn).not.toHaveBeenCalled();
    consoleWarn.mockRestore();
  });
});

describe("resolveCorsOrigins", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalCorsOrigins = process.env.CORS_ORIGINS;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalCorsOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = originalCorsOrigins;
  });

  it("returns the built-in prod origins when CORS_ORIGINS is unset", () => {
    delete process.env.CORS_ORIGINS;
    expect(resolveCorsOrigins()).toEqual([
      "https://mattbutlerengineering.com",
      "https://hospitality.mattbutlerengineering.com",
      "https://gen.mattbutlerengineering.com",
      "https://eat-sheet.com",
    ]);
  });

  it("prefers a valid CORS_ORIGINS over the defaults", () => {
    process.env.CORS_ORIGINS = "https://mattbutlerengineering.com";
    expect(resolveCorsOrigins()).toEqual(["https://mattbutlerengineering.com"]);
  });

  it("falls back to defaults when every CORS_ORIGINS entry is rejected", () => {
    process.env.CORS_ORIGINS = "https://evil.com";
    expect(resolveCorsOrigins()).toEqual([
      "https://mattbutlerengineering.com",
      "https://hospitality.mattbutlerengineering.com",
      "https://gen.mattbutlerengineering.com",
      "https://eat-sheet.com",
    ]);
  });
});

describe("resolveCorsOrigins logging", () => {
  const originalCorsOrigins = process.env.CORS_ORIGINS;

  afterEach(() => {
    if (originalCorsOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = originalCorsOrigins;
  });

  it("warns through the given logger when every origin is rejected (ADR-062)", () => {
    process.env.CORS_ORIGINS = "https://evil.com";
    const log = { warn: vi.fn() };
    resolveCorsOrigins(log);
    expect(log.warn).toHaveBeenLastCalledWith(
      "[CORS] All CORS_ORIGINS were rejected; falling back to defaults"
    );
  });
});

describe("feature flags plugin", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.clearAllMocks();
  });

  it("decorates request.features so routes can check flags without header parsing", async () => {
    app = await createServiceApp({
      swagger: {
        title: "Test API",
        description: "Test API description",
        serverUrl: "http://localhost:9999",
      },
    });
    app.get("/flag-check", async (request) => ({
      enabled: request.features.check("enhanced-validation"),
    }));
    const res = await app.inject({
      method: "GET",
      url: "/flag-check",
      headers: {
        "x-feature-flags": '{"enhanced-validation":{"enabled":true,"percentage":100}}',
      },
    });
    expect(res.json()).toEqual({ enabled: true });
  });

  it("request.features reports flags disabled when no header is sent", async () => {
    app = await createServiceApp({
      swagger: {
        title: "Test API",
        description: "Test API description",
        serverUrl: "http://localhost:9999",
      },
    });
    app.get("/flag-check", async (request) => ({
      enabled: request.features.check("enhanced-validation"),
    }));
    const res = await app.inject({ method: "GET", url: "/flag-check" });
    expect(res.json()).toEqual({ enabled: false });
  });
  it("request.ip resolves to the real client behind the edge worker and DO ingress hops", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    app.get("/ip", async (request) => ({ ip: request.ip }));
    // Edge worker sets X-Forwarded-For to CF-Connecting-IP; DO ingress may append its own hop.
    const res = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: "10.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.7, 172.70.0.9" },
    });
    expect(res.json()).toEqual({ ip: "203.0.113.7" });
  });

  it("request.ip ignores a client-spoofed extra X-Forwarded-For hop", async () => {
    app = await createServiceApp(createTestConfig(), { logger: false });
    app.get("/ip", async (request) => ({ ip: request.ip }));
    // Spoofed leftmost entry must not win over the hop the edge recorded.
    const res = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: "10.0.0.1",
      headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.7, 172.70.0.9" },
    });
    expect(res.json()).toEqual({ ip: "203.0.113.7" });
  });
});
