/// <reference types="@fastify/rate-limit" />
import { createHash } from "node:crypto";
import type { FastifyBaseLogger, FastifyPluginAsync, FastifyReply } from "fastify";
import { McpServer, createMcpHandler, validateOriginHeader } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { z } from "zod";
import {
  GUEST_AGENT_TOKEN_PREFIX,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  GUEST_AGENT_TOKEN_VERIFY_PATH,
  createProblemDetails,
  guestAgentTokenEndpoints,
  type VerifiedGuestAgentToken,
} from "@mbe/types";
import { mcpTokenId } from "./mcp-call-log.js";
import { registerGuestReadTools, type GuestMcpReadDeps } from "./guest-mcp-read-tools.js";
import { registerGuestWriteTools, type GuestMcpWriteDeps } from "./guest-mcp-write-tools.js";
import { agentApiOrigin } from "./venue-access.js";

/** Under /api/gen, the prefix edge and ingress already route to the agent service. */
const API_PREFIX = "/api";
export const GUEST_MCP_PATH = `${API_PREFIX}/gen/guest-mcp`;

const WWW_AUTHENTICATE = 'Bearer realm="mbe-guest-mcp"';
/**
 * The shape reservations' guest-agent-token service mints (`mbe_gat_` followed
 * by 32 random bytes in base64url). Nothing else is forwarded to the verifier.
 */
const GAT_SUFFIX_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const isGuestTokenShape = (token: string): boolean =>
  token.startsWith(GUEST_AGENT_TOKEN_PREFIX) &&
  GAT_SUFFIX_SHAPE.test(token.slice(GUEST_AGENT_TOKEN_PREFIX.length));
const JsonRpcBodySchema = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.record(z.string(), z.unknown())),
]);
const VERIFY_TIMEOUT_MS = 8_000;
const VerifyResponseSchema = guestAgentTokenEndpoints.verify.responses[200].body;

export type VerifyGuestTokenResult =
  | { readonly ok: true; readonly token: VerifiedGuestAgentToken }
  | { readonly ok: false; readonly reason: "unauthorized" }
  | { readonly ok: false; readonly reason: "unavailable"; readonly status?: number };

export type GuestTokenVerifier = (token: string) => Promise<VerifyGuestTokenResult>;

export interface GuestMcpRoutesOptions {
  /** Validates a guest agent token against reservations (tests inject a mock). */
  readonly verifyToken?: GuestTokenVerifier;
  /** Dependency overrides for the guest read tools (tests inject mocks). */
  readonly readDeps?: GuestMcpReadDeps;
  /** Dependency overrides for the guest write tools (tests inject mocks). */
  readonly writeDeps?: GuestMcpWriteDeps;
  readonly rateLimit?: { readonly max: number; readonly timeWindow: string };
  /**
   * Hostnames (no scheme, no port) of browser origins allowed to call the endpoint.
   * None by default: a request carrying an `Origin` header not listed here gets 403
   * (DNS-rebinding guard), as does `Origin: null`. Clients without an `Origin` are unaffected.
   */
  readonly allowedOrigins?: readonly string[];
}

const defaultVerifyToken: GuestTokenVerifier = async (token) => {
  const serviceToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!serviceToken) {
    return { ok: false, reason: "unavailable" };
  }

  const url = `${agentApiOrigin(process.env.API_BASE_URL)}${GUEST_AGENT_TOKEN_VERIFY_PATH}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        [GUEST_AGENT_TOKEN_SERVICE_HEADER]: serviceToken,
        "content-type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  if (response.status === 401 || response.status === 403) {
    return { ok: false, reason: "unauthorized" };
  }
  if (!response.ok) {
    return { ok: false, reason: "unavailable", status: response.status };
  }

  try {
    const parsed = VerifyResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return { ok: false, reason: "unavailable", status: response.status };
    }
    return { ok: true, token: parsed.data.data };
  } catch {
    return { ok: false, reason: "unavailable", status: response.status };
  }
};

/**
 * Stateless guest MCP server (#13691, #13692, #13693). Scoped to the verified guest
 * token and intentionally isolated from the staff MCP endpoint.
 */
function createGuestMcpServer(
  token: VerifiedGuestAgentToken,
  bearerToken: string,
  log: FastifyBaseLogger,
  readDeps?: GuestMcpReadDeps,
  writeDeps?: GuestMcpWriteDeps
): McpServer {
  const server = new McpServer(
    { name: "mbe-guest", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerGuestReadTools(server, { token, bearerToken, log, deps: readDeps });
  registerGuestWriteTools(server, { token, bearerToken, log, deps: writeDeps });
  return server;
}

const unauthorized = (reply: FastifyReply, detail: string) =>
  reply
    .code(401)
    .header("WWW-Authenticate", WWW_AUTHENTICATE)
    .send(createProblemDetails(401, "Unauthorized", detail));

export const guestMcpRoutes: FastifyPluginAsync<GuestMcpRoutesOptions> = async (
  fastify,
  options
) => {
  const verifyToken = options.verifyToken ?? defaultVerifyToken;
  const limit = options.rateLimit ?? { max: 60, timeWindow: "1 minute" };
  const tokenOf = (header: string | undefined) =>
    header?.startsWith("Bearer ") ? header.slice(7).trim() : "";

  // Per token, keyed by SHA-256 digest so raw bearer tokens are never stored as rate-limit keys.
  const tokenLimiter = fastify.createRateLimit({
    max: limit.max,
    timeWindow: limit.timeWindow,
    keyGenerator: (request) =>
      createHash("sha256").update(tokenOf(request.headers.authorization)).digest("hex"),
  });

  // Per client IP for refused tokens: prevents made-up tokens from exhausting fresh per-token
  // buckets and hammering the internal verifier. Slots are taken ahead of the call and refunded
  // unless the verifier rejects the token with 401/403.
  const refusedLimiter = fastify.createRateLimit({ max: 10, timeWindow: "1 minute" });

  const tooMany = (reply: FastifyReply, retryAfter: number) =>
    reply
      .code(429)
      .header("Retry-After", retryAfter)
      .send(
        createProblemDetails(
          429,
          "Too Many Requests",
          `Rate limit exceeded. Retry after ${retryAfter} seconds.`
        )
      );

  const allowedOrigins = [...(options.allowedOrigins ?? [])];

  fastify.post(GUEST_MCP_PATH, async (request, reply) => {
    const startedAt = Date.now();
    const logCall = (
      outcome:
        | "origin_forbidden"
        | "invalid_token_shape"
        | "rate_limited"
        | "refused_rate_limited"
        | "unauthorized"
        | "ok"
        | "error",
      fields?: { readonly tokenId?: string; readonly venueId?: string }
    ) =>
      request.log.info(
        {
          surface: "guest-mcp",
          ...fields,
          outcome,
          durationMs: Date.now() - startedAt,
        },
        "guest mcp request"
      );

    if (!validateOriginHeader(request.headers.origin, allowedOrigins).ok) {
      logCall("origin_forbidden");
      return reply
        .code(403)
        .send(createProblemDetails(403, "Forbidden", "This origin is not allowed."));
    }

    const token = tokenOf(request.headers.authorization);
    if (!isGuestTokenShape(token)) {
      logCall("invalid_token_shape");
      return unauthorized(reply, "A guest agent token is required.");
    }

    const tokenHashId = mcpTokenId(token);
    const rate = await tokenLimiter(request);
    if (!rate.isAllowed && rate.isExceeded) {
      logCall("rate_limited", { tokenId: tokenHashId });
      return tooMany(reply, rate.ttlInSeconds);
    }

    const slot = await refusedLimiter(request);
    const refund = () => refusedLimiter(request, { refund: true });
    if (!slot.isAllowed && slot.isExceeded) {
      await refund();
      logCall("refused_rate_limited", { tokenId: tokenHashId });
      return tooMany(reply, slot.ttlInSeconds);
    }

    const verification = await verifyToken(token);
    if (!verification.ok) {
      if (verification.reason === "unauthorized") {
        logCall("unauthorized", { tokenId: tokenHashId });
        return unauthorized(reply, "The guest agent token is invalid, expired or revoked.");
      }
      await refund();
      request.log.error(
        {
          surface: "guest-mcp",
          status: verification.status,
          outcome: "verifier_unavailable",
          durationMs: Date.now() - startedAt,
        },
        "guest mcp token check failed"
      );
      return reply
        .code(503)
        .send(
          createProblemDetails(503, "Service Unavailable", "Couldn't verify the token right now.")
        );
    }

    await refund();

    const parsedBody = JsonRpcBodySchema.safeParse(request.body);
    if (!parsedBody.success) {
      logCall("error", {
        tokenId: verification.token.tokenId,
        venueId: verification.token.venueId,
      });
      return reply
        .code(400)
        .send(createProblemDetails(400, "Bad Request", "Invalid MCP JSON-RPC request body."));
    }

    const handler = createMcpHandler(() =>
      createGuestMcpServer(
        verification.token,
        token,
        request.log,
        options.readDeps,
        options.writeDeps
      )
    );
    reply.hijack();
    reply.raw.on("close", () => {
      void handler.close();
    });

    try {
      await toNodeHandler(handler)(request.raw, reply.raw, parsedBody.data);
      logCall("ok", {
        tokenId: verification.token.tokenId,
        venueId: verification.token.venueId,
      });
    } catch (error) {
      logCall("error", {
        tokenId: verification.token.tokenId,
        venueId: verification.token.venueId,
      });
      throw error;
    }
  });

  // Stateless server: no standalone SSE stream and no session to delete.
  const notAllowed = async (_request: unknown, reply: FastifyReply) =>
    reply
      .code(405)
      .header("Allow", "POST")
      .send(
        createProblemDetails(405, "Method Not Allowed", "This MCP endpoint only accepts POST.")
      );
  fastify.get(GUEST_MCP_PATH, notAllowed);
  fastify.delete(GUEST_MCP_PATH, notAllowed);
};
