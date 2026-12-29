import { createRemoteJWKSet, jwtVerify } from "jose";
import type { JWTPayload as VerifiedJWTPayload } from "jose";
import fp from "fastify-plugin";
import type { FastifyInstance, FastifyRequest, FastifyReply, FastifyPluginAsync } from "fastify";
import type { JWTPayload, AuthUser } from "../types/index.js";
import { createProblemDetails, titleForStatus } from "@mbe/types";

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
  interface FastifyInstance {
    authBypassTestMode: boolean;
  }
}

export interface AuthPluginOptions {
  /** OIDC authority URL (issuer) */
  authority: string;
  /** Expected audience */
  audience: string;
  /** Routes to exclude from token verification (e.g., ["/health"]) */
  excludePaths?: string[];
  /**
   * When true, requests opting in via the bypass header skip JWT validation
   * and receive a hardcoded admin identity. Resolved once from AUTH_BYPASS_IN_TESTS
   * in getAuthPluginOptionsFromEnv(). Never set this in production.
   */
  bypassTestMode?: boolean;
  /**
   * Verifies a Bearer token and returns its decoded claims, or throws on any
   * validation failure. Optional seam (ADR-020 injection style): defaults to the
   * standard OIDC/JWKS adapter (createRemoteJWKSet + jwtVerify, per ADR-010), so
   * existing consumers need not pass it. Tests inject a stub to exercise
   * verification-failure branches without network I/O.
   */
  verifier?: JwtVerifier;
}

/**
 * Verifier seam: given a raw Bearer token, resolve the decoded JWT claims or
 * throw. The default implementation ({@link createJoseVerifier}) uses standard
 * OIDC/JWKS verification (ADR-010); consumers/tests may inject an alternative.
 */
export type JwtVerifier = (token: string) => Promise<VerifiedJWTPayload>;

/**
 * The SINGLE definition of the security-critical test-bypass predicate, shared
 * by the onRequest hook and {@link requireAuth} so the two can never drift.
 *
 * Positive opt-in gate: the bypass activates ONLY when NODE_ENV=test AND the
 * plugin was registered with bypassTestMode AND the request opted in via the
 * bypass header. Production, staging, and an unset NODE_ENV all leave it OFF, so
 * one bad deploy config cannot grant a hardcoded admin identity on a live service.
 */
export function isTestBypass(
  request: Pick<FastifyRequest, "headers">,
  bypassTestMode: boolean
): boolean {
  return (
    process.env.NODE_ENV === "test" && bypassTestMode && request.headers["x-auth-bypass"] === "true"
  );
}

/**
 * Pure mapping from verified JWT claims to an {@link AuthUser}. Returns null when
 * the payload lacks a string `sub` claim, letting the caller emit the specific
 * "missing sub" 401. Extracted so the mapping is table-testable in isolation.
 */
export function toAuthUser(payload: VerifiedJWTPayload): AuthUser | null {
  if (typeof payload.sub !== "string") {
    return null;
  }

  const jwtPayload: JWTPayload = {
    ...payload,
    sub: payload.sub,
    iss: payload.iss ?? "",
    aud: payload.aud ?? "",
    exp: payload.exp ?? 0,
    iat: payload.iat ?? 0,
    email: payload.email as string | undefined,
    email_verified: payload.email_verified as boolean | undefined,
    name: payload.name as string | undefined,
    picture: payload.picture as string | undefined,
  };

  return {
    id: jwtPayload.sub,
    email: jwtPayload.email,
    name: jwtPayload.name,
    picture: jwtPayload.picture,
    emailVerified: jwtPayload.email_verified,
    raw: jwtPayload,
  };
}

/** The token could not be checked, which says nothing about whether it is valid. */
export class VerifierUnavailableError extends Error {}

/** jose's key lookup errors that the token itself causes; any other is a failed read. */
const TOKEN_FAULT_CODES: ReadonlySet<unknown> = new Set([
  "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
  "ERR_JOSE_NOT_SUPPORTED",
]);

/** After a failed read, wait this long before asking again; jose itself would ask on every request. */
const KEY_LIST_RETRY_MS = 2_000;

function isTokenFault(error: unknown): boolean {
  return TOKEN_FAULT_CODES.has((error as { code?: unknown } | null)?.code);
}

/**
 * Default verifier: standard OIDC/JWKS verification via jose (ADR-010, no Auth0
 * SDK). Fetches signing keys from `{authority}/.well-known/jwks.json` and checks
 * the issuer (normalized to a trailing slash) and audience. Behaviour is
 * identical to the previously-inline verification path.
 */
export function createJoseVerifier(authority: string, audience: string): JwtVerifier {
  const normalizedAuthority = authority.replace(/\/$/, "");
  const jwksUri = `${normalizedAuthority}/.well-known/jwks.json`;
  const JWKS = createRemoteJWKSet(new URL(jwksUri));
  const issuer = `${normalizedAuthority}/`;

  let retryAt = 0;
  const signingKey = async (...args: Parameters<typeof JWKS>) => {
    // Usable cached keys never wait: only a lookup that needs the provider does.
    if (!JWKS.fresh && Date.now() < retryAt) throw new VerifierUnavailableError("Key list paused");
    try {
      return await JWKS(...args);
    } catch (error) {
      if (isTokenFault(error)) throw error;
      retryAt = Date.now() + KEY_LIST_RETRY_MS;
      throw new VerifierUnavailableError("Key list could not be read", { cause: error });
    }
  };

  return async (token) => {
    const { payload } = await jwtVerify(token, signingKey, {
      issuer,
      audience,
      algorithms: ["RS256"],
    });
    return payload;
  };
}

type FailureLimiter = (
  request: FastifyRequest,
  options?: { increment?: boolean; refund?: boolean }
) => Promise<{ isAllowed: boolean; isExceeded?: boolean; ttlInSeconds?: number }>;

type FailureBudget = (
  request: FastifyRequest
) => Promise<{ retryAfter: number } | { settle: (failed: boolean) => Promise<void> }>;

/**
 * A per-IP budget of failed verifications over `@fastify/rate-limit`'s
 * `createRateLimit`, or undefined when the consumer registered no limiter. The
 * cast supplies its shape because @mbe/auth does not depend on that package.
 * (`fastify.rateLimit()` only builds a hook handler; calling it limits nothing.)
 *
 * With `reserve`, a slot is taken before verifying and given back on success, so
 * attempts sent together cannot all pass; in-flight ones count against `max`.
 * Without it the budget is only read first and failures are counted afterwards.
 */
function createFailureBudget(
  fastify: FastifyInstance,
  { max, reserve }: { max: number; reserve: boolean }
): FailureBudget | undefined {
  if (!fastify.hasDecorator("createRateLimit")) return undefined;
  const { createRateLimit } = fastify as unknown as {
    createRateLimit: (opts: { max: number; timeWindow: string }) => FailureLimiter;
  };
  const limiter = createRateLimit.call(fastify, { max, timeWindow: "1 minute" });

  return async (request) => {
    const refund = async () => {
      await limiter(request, { refund: true });
    };
    const state = await limiter(request, { increment: reserve });
    if (!state.isAllowed && state.isExceeded) {
      if (reserve) await refund();
      return { retryAfter: state.ttlInSeconds ?? 60 };
    }
    return {
      settle: async (failed) => {
        if (reserve && !failed) await refund();
        if (!reserve && failed) await limiter(request);
      },
    };
  };
}

/**
 * Fastify plugin for JWT validation using OIDC provider's JWKS.
 *
 * **Rate limiting:** This plugin does NOT enforce rate limiting itself.
 * Consumers MUST register `@fastify/rate-limit` (or equivalent) before
 * registering this plugin. An `onReady` hook will log a warning if the
 * `rateLimit` decorator is missing at startup.
 */
async function authPluginImpl(fastify: FastifyInstance, options: AuthPluginOptions) {
  const { authority, audience, excludePaths = [], bypassTestMode = false } = options;

  // Verifier seam: default to the standard OIDC/JWKS adapter (ADR-010), or the
  // injected verifier when provided. Default behaviour is identical to before.
  const verify = options.verifier ?? createJoseVerifier(authority, audience);

  // Expose bypassTestMode on the instance so requireAuth (a standalone preHandler)
  // can consult it without reading process.env at request time.
  fastify.decorate("authBypassTestMode", bypassTestMode);

  // Prominent startup warning when the test auth bypass is enabled. The bypass
  // grants a hardcoded admin identity with no JWT validation, so it must never
  // be active outside tests (only active when NODE_ENV=test, via the guard in the onRequest hook).
  if (bypassTestMode) {
    fastify.log.warn(
      "AUTH_BYPASS_IN_TESTS=true — auth bypass is ENABLED. Matching requests " +
        "skip JWT validation and receive a hardcoded admin identity. This bypass is default " +
        "OFF and only activates when NODE_ENV=test. NEVER set AUTH_BYPASS_IN_TESTS in production."
    );
  }

  // Warn if rate limiting has not been registered by the consuming service.
  // The auth plugin delegates rate limiting to consumers (e.g., @fastify/rate-limit).
  fastify.addHook("onReady", async () => {
    if (!fastify.hasDecorator("rateLimit")) {
      fastify.log.warn(
        "Auth plugin registered without rate limiting — register @fastify/rate-limit before @mbe/auth to protect auth endpoints"
      );
    }
  });

  // Per-IP budgets for FAILED verifications. The consumer's global limiter is a
  // route hook, which runs after this one, so a rejected token never reaches it.
  // JWTs and opaque tokens are budgeted apart: one service (the agent's MCP
  // endpoint) forwards its callers' personal access tokens from a single IP, and
  // their failures must not block the JWTs it sends from that same IP.
  // JWTs are not reserved: a page load verifies more than 10 at once.
  const jwtFailures = createFailureBudget(fastify, { max: 10, reserve: false });
  const opaqueFailures = createFailureBudget(fastify, { max: 100, reserve: true });

  // github[js/missing-rate-limiting] - rate limiting is the consumer's responsibility.
  // Consuming services (e.g., services/users) register @fastify/rate-limit globally
  // before this plugin, so all routes — including this onRequest hook — are covered.
  fastify.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    // 1. Explicit test bypass — the single predicate, shared with requireAuth.
    if (isTestBypass(request, bypassTestMode)) {
      request.user = {
        id: "auth0|user-123",
        email: "test@example.com",
        raw: {
          sub: "auth0|user-123",
          iss: "https://test.auth0.com",
          aud: ["https://api.test.com"],
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000),
          permissions: ["admin"],
        },
      };
      return;
    }

    // 2. Skip excluded paths
    if (excludePaths.some((path) => request.url.startsWith(path))) {
      return;
    }

    // 3. Regular JWT Validation
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return;
    }

    const token = authHeader.slice(7);

    // 4. Refuse to verify once this IP has used up its failed-attempt budget.
    // A personal access token is opaque whatever else it looks like.
    const isJwt = !token.startsWith("mbe_pat_") && token.split(".").length === 3;
    const attempt = await (isJwt ? jwtFailures : opaqueFailures)?.(request);
    if (attempt && "retryAfter" in attempt) {
      return reply
        .code(429)
        .header("Retry-After", attempt.retryAfter)
        .send(createProblemDetails(429, titleForStatus(429), "Authentication rate limit exceeded"));
    }

    // 5. Verify the token via the seam, then map claims to the request user.
    try {
      const payload = await verify(token);
      const user = toAuthUser(payload);

      if (!user) {
        await attempt?.settle(true);
        request.log.warn("JWT missing required 'sub' claim");
        return reply
          .code(401)
          .send(createProblemDetails(401, titleForStatus(401), "Invalid token: missing sub"));
      }

      await attempt?.settle(false);
      request.user = user;
    } catch (error) {
      if (error instanceof VerifierUnavailableError) {
        await attempt?.settle(false);
        request.log.error({ err: error }, "JWT could not be checked");
        return reply
          .code(503)
          .send(
            createProblemDetails(
              503,
              titleForStatus(503),
              "Sign-in could not be checked. Try again in a moment."
            )
          );
      }
      // An expired token had a good signature (jose checks that first), so it is
      // a client due for a refresh rather than a guess.
      await attempt?.settle((error as { code?: unknown } | null)?.code !== "ERR_JWT_EXPIRED");
      request.log.warn({ error }, "JWT validation failed");
      return reply.code(401).send(createProblemDetails(401, titleForStatus(401), "Invalid token"));
    }
  });
}

export const authPlugin: FastifyPluginAsync<AuthPluginOptions> = fp(authPluginImpl, {
  name: "@mbe/auth",
  fastify: "5.x",
});

export function hasPermission(user: AuthUser | undefined, permission: string): boolean {
  const permissions = user?.raw?.permissions;
  if (!Array.isArray(permissions)) return false;
  return permissions.includes(permission);
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const bypassTestMode = (request.server as FastifyInstance).authBypassTestMode ?? false;
  if (!request.user && !isTestBypass(request, bypassTestMode)) {
    return reply
      .code(401)
      .send(
        createProblemDetails(401, titleForStatus(401), "Missing or invalid authorization header")
      );
  }
}

export async function optionalAuth(_request: FastifyRequest, _reply: FastifyReply) {}

export function getAuthPluginOptionsFromEnv(): AuthPluginOptions {
  const authority = process.env.AUTH_AUTHORITY;
  const audience = process.env.AUTH_AUDIENCE;

  if (!authority || !audience) {
    throw new Error("Missing required auth environment variables: AUTH_AUTHORITY, AUTH_AUDIENCE");
  }

  return {
    authority,
    audience,
    excludePaths: ["/health", "/docs", "/v1/webhooks"],
    bypassTestMode: process.env.AUTH_BYPASS_IN_TESTS === "true",
  };
}
