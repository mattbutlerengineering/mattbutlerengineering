import { createProblemDetails } from "@mbe/types";
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from "fastify";
import addFormats from "ajv-formats";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import ScalarApiReference from "@scalar/fastify-api-reference";
import {
  authPlugin,
  createJoseVerifier,
  getAuthPluginOptionsFromEnv,
  type JwtVerifier,
} from "@mbe/auth/fastify";
import { createFeatureFlagsPlugin } from "./feature-flags.js";
import {
  createRequestIdMiddleware,
  errorRatePlugin_,
  createRateLimitMonitor,
  type RateLimitMonitor,
} from "./observability/index.js";
import { createLatencyTracker, type LatencyTracker } from "./health.js";
import { pathOnly } from "@mbe/sentry";
import { sentryFastifyPlugin } from "@mbe/sentry/node";
import { errorHandlerPlugin } from "./error-handler.js";
import { validateStartupConfig } from "./validate-startup-config.js";
import { applyVersioning } from "./apply-versioning.js";
import type { ApiVersioningConfig } from "./apply-versioning.js";
import { registerHealthRoutes } from "./health-routes.js";
import type { HealthDb, HealthRouteConfig } from "./health-routes.js";
import { registerReadinessRoutes } from "./readiness-routes.js";
import type { Auth0CheckResult } from "./health.js";
export type { ApiVersioningConfig } from "./apply-versioning.js";

/**
 * ajv-formats' CJS/ESM interop declares its default export as an ES-module
 * `export default`, which under this repo's `moduleResolution: "NodeNext"`
 * resolves the import binding to the whole CJS module namespace type rather
 * than the callable plugin — a known ajv-formats packaging quirk, not a
 * runtime bug (Node's own CJS/ESM interop binds the default import to the
 * actual `module.exports` function correctly). Cast through Fastify's own
 * exposed ajv-plugin element type instead of adding `ajv` as a direct
 * dependency solely for this one type.
 */
type AjvCompilerPlugin = NonNullable<NonNullable<FastifyServerOptions["ajv"]>["plugins"]>[number];

/**
 * Swagger/OpenAPI configuration for the service.
 */
export interface SwaggerConfig {
  readonly title: string;
  readonly description: string;
  readonly serverUrl: string;
  readonly version?: string;
}

/**
 * Database a service owns. createServiceApp wires the whole Postgres lifecycle
 * from this one value: health routes, the DB-aware /ready probe, and
 * `onClose` -> `db.shutdown()` so the pg pool is released on every SIGTERM
 * (startServiceServer ends with process.exit, so no `beforeExit` hook fires).
 */
export interface ServiceDatabaseConfig {
  /** DatabaseInstance from @mbe/database (or a compatible stub in tests). */
  readonly db: HealthDb & { readonly shutdown: () => Promise<void> };
  /** Paths served by the shared health handler (e.g. /health plus a prefixed alias). */
  readonly healthRoutes: readonly HealthRouteConfig[];
  /** Overrides the shared Auth0 JWKS check — for tests without network. */
  readonly checkAuth0?: () => Promise<Auth0CheckResult>;
}

/**
 * Configuration for createServiceApp.
 * Services provide only the values that differ; shared bootstrap is handled internally.
 */
export interface ServiceAppConfig {
  /** Swagger/OpenAPI metadata — differs per service */
  readonly swagger: SwaggerConfig;
  /** API versioning — defaults to v1 → v2, sunset in 6 months */
  readonly apiVersioning?: ApiVersioningConfig;
  /** Optional hook to register service-specific JSON schemas before plugins */
  readonly registerSchemas?: (fastify: FastifyInstance) => void;
  /** Owns the service's database: health, /ready, and pool shutdown on close. */
  readonly database?: ServiceDatabaseConfig;
  /**
   * Wraps the default OIDC/JWKS verifier, e.g. to accept a second kind of
   * bearer ahead of it. Receives the default verifier as the fallback.
   */
  readonly wrapAuthVerifier?: (fallback: JwtVerifier) => JwtVerifier;
  /**
   * Path prefixes the global auth hook skips, for a route that authenticates
   * its own bearer (e.g. a personal access token the service can't verify).
   * Such a route must do its own check.
   */
  readonly authExcludePaths?: readonly string[];
  /** Optional Fastify router `maxParamLength` override (default 100). */
  readonly maxParamLength?: number;
}

export interface AppOptions {
  logger?: boolean | object;
  /** Optional Fastify schema controller override (e.g. deferred compilers in test harnesses). */
  schemaController?: FastifyServerOptions["schemaController"];
}

/**
 * The slice of the Fastify (pino) logger the CORS helpers use. Optional: a
 * caller outside the boot path (e.g. a per-request origin check) passes none
 * and the helpers stay silent rather than writing to console (ADR-062).
 */
export interface CorsLog {
  warn(obj: object, msg: string): void;
  warn(msg: string): void;
}

/**
 * Validates CORS origins from the CORS_ORIGINS env var against an allowlist.
 * Accepts *.mattbutlerengineering.com and the eat-sheet.com apex in all
 * environments and localhost
 * origins only in development. Returns only the origins that pass validation.
 */
export function validateCorsOrigins(origins: string[], log?: CorsLog): string[] {
  const validPatterns = [
    /^https:\/\/([a-z-]+\.)?mattbutlerengineering\.com$/,
    /^https:\/\/eat-sheet\.com$/,
    ...(process.env.NODE_ENV === "development" ? [/^http:\/\/localhost:\d+$/] : []),
  ];

  const validated: string[] = [];
  for (const origin of origins) {
    const trimmed = origin.trim();
    if (validPatterns.some((p) => p.test(trimmed))) {
      validated.push(trimmed);
    } else {
      log?.warn({ origin: trimmed }, "[CORS] Rejected invalid origin from CORS_ORIGINS");
    }
  }
  return validated;
}

/**
 * The CORS origin allowlist this service actually registers: `CORS_ORIGINS`
 * (validated) when set and non-empty, else the built-in prod list plus
 * localhost in development. Exported so any handler that must set its own
 * `Access-Control-Allow-Origin` (a raw-stream route that bypasses the
 * `@fastify/cors` hook — see the SSE note below) reflects the same policy
 * instead of hardcoding its own.
 */
export function resolveCorsOrigins(log?: CorsLog): string[] {
  const defaultDevOrigins = [
    "http://localhost:3000",
    "http://localhost:3002",
    "http://localhost:3003",
    "http://localhost:3004",
    "http://localhost:5173",
    "http://localhost:5174",
  ];
  const prodOrigins = [
    "https://mattbutlerengineering.com",
    "https://hospitality.mattbutlerengineering.com",
    "https://gen.mattbutlerengineering.com",
    // Hospitality is also served at the eat-sheet.com apex (#7709).
    "https://eat-sheet.com",
  ];
  const defaultOrigins = [
    ...prodOrigins,
    ...(process.env.NODE_ENV === "development" ? defaultDevOrigins : []),
  ];

  const envOrigins = process.env.CORS_ORIGINS?.split(",");
  const validatedEnv = envOrigins ? validateCorsOrigins(envOrigins, log) : null;
  if (validatedEnv && validatedEnv.length === 0) {
    log?.warn("[CORS] All CORS_ORIGINS were rejected; falling back to defaults");
  }
  return validatedEnv && validatedEnv.length > 0 ? validatedEnv : defaultOrigins;
}

/**
 * Resolves the OpenAPI server URL for Swagger "Try it out".
 * In production, API_BASE_URL (set on every DO service) overrides the
 * configured serverUrl. Routes register their full public path prefix
 * (e.g. /api/v1/users), so only the URL's origin is used — API_BASE_URL
 * carries an /api path suffix that would double up if used verbatim.
 * Production-only because the agent service sets API_BASE_URL to a
 * different port in local dev (gen-app links, not this service's origin).
 */
function resolveSwaggerServerUrl(fallbackUrl: string, log: FastifyInstance["log"]): string {
  const base = process.env.API_BASE_URL;
  if (process.env.NODE_ENV !== "production" || !base) return fallbackUrl;
  try {
    return new URL(base).origin;
  } catch {
    log.warn({ apiBaseUrl: base, fallbackUrl }, "API_BASE_URL is not a valid URL; using fallback");
    return fallbackUrl;
  }
}

async function registerDatabase(
  fastify: FastifyInstance,
  database: ServiceDatabaseConfig
): Promise<void> {
  const { db, healthRoutes, checkAuth0 } = database;
  // Runs after fastify has drained in-flight requests. shutdown() is idempotent.
  fastify.addHook("onClose", async () => db.shutdown());
  await fastify.register(registerHealthRoutes, {
    db,
    routes: healthRoutes,
    ...(checkAuth0 && { checkAuth0 }),
  });
  await fastify.register(registerReadinessRoutes, { prisma: db.prisma });
}

/** One login may run every screen in a venue. */
const SIGNED_IN_REQUESTS_PER_MINUTE = 600;
/** Per address. */
const ANONYMOUS_REQUESTS_PER_MINUTE = 100;

/**
 * Creates a Fastify application with all shared plugins pre-registered:
 * CORS, request-ID, error-rate tracking, rate-limiting, Swagger/Scalar,
 * Auth0, Sentry, and API versioning.
 *
 * Services call this instead of duplicating ~100 lines of identical bootstrap,
 * then register their own routes on the returned instance.
 */
export async function createServiceApp(
  config: ServiceAppConfig,
  options: AppOptions = {}
): Promise<FastifyInstance> {
  // Fail fast on malformed startup config (e.g. a typo'd AUTH_AUTHORITY) so a
  // bad deploy crashes loudly instead of serving traffic behind a red readiness
  // probe. One place, one schema for every service. See ADR-021.
  validateStartupConfig();

  const fastify = Fastify({
    logger: options.logger ?? true,
    ...(options.schemaController ? { schemaController: options.schemaController } : {}),
    ...(config.maxParamLength !== undefined
      ? { routerOptions: { maxParamLength: config.maxParamLength } }
      : {}),
    logController: new LogController({ disableRequestLogging: true }),
    // Production path is client -> Cloudflare edge worker -> DO ingress ->
    // container. The worker overwrites X-Forwarded-For with CF-Connecting-IP
    // (infrastructure/worker/origin-proxy.js); DO ingress may append one more
    // hop. Trusting exactly 2 hops makes request.ip the real client in both
    // cases, so per-IP rate limits key on it, while an extra client-supplied
    // leftmost entry cannot pick the effective IP. A bare `true` would trust it.
    trustProxy: (_address, hop) => hop < 2,
    // ajv-formats is registered explicitly (rather than relied on as an
    // implicit default of @fastify/ajv-compiler) so `format: "email"` /
    // `format: "uri"` keywords are enforced regardless of that dependency's
    // internal defaults. See packages/types/src/schemas/json-schema.ts's
    // stripRequestOverConstraints, which strips `pattern` when `format` is
    // also present on the assumption that format enforcement is active here.
    ajv: {
      customOptions: { strict: false },
      plugins: [addFormats as unknown as AjvCompilerPlugin],
    },
  });

  // Register service-specific schemas (if provided)
  if (config.registerSchemas) {
    config.registerSchemas(fastify);
  }

  // --- CORS ---
  const corsOrigins = resolveCorsOrigins(fastify.log);

  await fastify.register(cors, {
    origin: corsOrigins,
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-guest-token",
      "x-member-token",
      "x-session-id",
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  });

  // --- Observability ---
  // Propagate X-Request-ID from edge router for distributed tracing
  await fastify.register(createRequestIdMiddleware());

  // Track per-endpoint error rates (exposed via health check)
  await fastify.register(errorRatePlugin_);

  // Parse x-feature-flags once per request; routes use request.features
  await fastify.register(createFeatureFlagsPlugin());

  const rateLimitMonitor = createRateLimitMonitor();
  fastify.decorate("rateLimitMonitor", rateLimitMonitor);

  // Latency tracker for DB ping anomaly detection — shared via fastify decorator
  // so health routes don't need it passed as a parameter
  fastify.decorate("latencyTracker", createLatencyTracker());

  // --- Rate limiting ---
  // Every tablet in a restaurant shares one address, and one staff page makes up
  // to 25 requests, so a signed-in person is counted on their own (#14755). The
  // auth hook has verified the token before this limiter's route hook runs.
  // The prefixes keep a forged X-Forwarded-For from naming a person.
  await fastify.register(rateLimit, {
    keyGenerator: (req) => (req.user ? `user:${req.user.raw.sub}` : `ip:${req.ip}`),
    max: (req) => (req.user ? SIGNED_IN_REQUESTS_PER_MINUTE : ANONYMOUS_REQUESTS_PER_MINUTE),
    timeWindow: "1 minute",
    onExceeded: (req) => {
      const ip = req.ip;
      const endpoint = pathOnly(req.url);
      rateLimitMonitor.recordHit(ip, endpoint);
      req.log.warn({ ip, endpoint, timestamp: new Date().toISOString() }, "Rate limit exceeded");
    },
  });

  // Fastify's default not-found handler runs outside the route pipeline, so
  // the limiter's onRoute hook (which attaches to every *registered* route)
  // never sees an unmatched path — 404s were completely unbounded. Passing
  // fastify.rateLimit() with no options reuses the exact global
  // pluginComponent/store above (same buckets, same keys), so
  // path-scanning counts against the identical budget every real endpoint uses.
  // The body is an RFC 9457 problem (ADR-002, ADR-068), like every other error.
  // TS requires a handler for the (opts, handler) overload.
  fastify.setNotFoundHandler({ preHandler: fastify.rateLimit() }, (request, reply) => {
    reply
      .code(404)
      .type("application/problem+json")
      .send(
        createProblemDetails(
          404,
          "Not Found",
          `Route ${request.method}:${request.url} not found`,
          "about:blank",
          request.url
        )
      );
  });

  // --- Swagger / OpenAPI ---
  const swaggerVersion = config.swagger.version ?? "1.0.0";
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: config.swagger.title,
        description: config.swagger.description,
        version: swaggerVersion,
      },
      servers: [{ url: resolveSwaggerServerUrl(config.swagger.serverUrl, fastify.log) }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
        },
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: false,
    },
  });

  await fastify.register(ScalarApiReference, {
    routePrefix: "/reference",
    configuration: {
      content: () => fastify.swagger(),
    },
  });

  // --- Auth ---
  if (process.env.AUTH_AUTHORITY && process.env.AUTH_AUDIENCE) {
    const envOptions = getAuthPluginOptionsFromEnv();
    const authOptions = config.authExcludePaths?.length
      ? {
          ...envOptions,
          excludePaths: [...(envOptions.excludePaths ?? []), ...config.authExcludePaths],
        }
      : envOptions;
    await fastify.register(
      authPlugin,
      config.wrapAuthVerifier
        ? {
            ...authOptions,
            verifier: config.wrapAuthVerifier(
              createJoseVerifier(authOptions.authority, authOptions.audience)
            ),
          }
        : authOptions
    );
  } else if (process.env.NODE_ENV === "production") {
    throw new Error("Fail-closed: AUTH_AUTHORITY and AUTH_AUDIENCE are required in production");
  } else {
    fastify.log.warn("Skipping Auth0 plugin registration (dev/test mode)");
  }

  // --- Sentry ---
  // Register Sentry error handler (no-op without SENTRY_DSN)
  await fastify.register(sentryFastifyPlugin);

  // --- Error Handler (RFC 7807) ---
  await fastify.register(errorHandlerPlugin);

  // --- Baseline security headers ---
  // JSON-only API: hardening for browsers, no CSP. Does not touch CORS.
  fastify.addHook("onSend", async (_request, reply) => {
    // Raw-stream routes (SSE) commit headers themselves; nothing left to set.
    if (reply.raw.headersSent) return;
    reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
  });

  // --- API Versioning ---
  // Policy (successor computation, sunset headers, deprecation decorators) is
  // governed by ADR-002 and lives in apply-versioning.ts.
  applyVersioning(fastify, config.apiVersioning);

  // --- Database lifecycle ---
  if (config.database) {
    await registerDatabase(fastify, config.database);
  }

  return fastify;
}

declare module "fastify" {
  interface FastifyInstance {
    rateLimitMonitor: RateLimitMonitor;
    latencyTracker: LatencyTracker;
  }
}
