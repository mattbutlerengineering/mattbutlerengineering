/// <reference types="@fastify/rate-limit" />
import { createHash } from "node:crypto";
import type { FastifyBaseLogger, FastifyPluginAsync, FastifyReply } from "fastify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
// eslint-disable-next-line no-restricted-imports -- MCP tools call the reservations API on behalf of the token's user
import { createApiClient } from "@mbe/api-client";
import { createProblemDetails } from "@mbe/types";
import { z } from "zod";
import { createAgentTools } from "./gen-agent-tools.js";
import { agentApiOrigin } from "./gen-agent.js";
import { refusalOf, type ApiClient } from "./gen-tool-support.js";
import { mcpTokenId, startMcpCall } from "./mcp-call-log.js";
import { captureMcpToolError } from "./mcp-sentry.js";
import { mcpResult, mcpToolTitle } from "./mcp-result.js";
import { projectMcpResult } from "./mcp-project.js";
import { registerWriteTools } from "./mcp-write-tools.js";

/**
 * Remote MCP endpoint (#9666): the same venue tools the in-app chat uses, for
 * an external client's own model. A read-only token (the default) sees only the
 * read tools below; a write-scoped one (#9778) also sees the three confirmed
 * write tools (#9781, `mcp-write-tools.ts`). Authenticated by the user's
 * personal access token, which is forwarded to the reservations API; that API's
 * venue-membership check and write allowlist are the authority.
 */
const VENUE_TOOL_NAMES = [
  "check_availability",
  "explain_availability",
  "lookup_reservation",
  "search_guests",
  "list_today_reservations",
] as const;

/**
 * These tools point the model at `check_booking_time`, a POST that a read-only token
 * can't send and a write token's allowlist doesn't include, so it isn't served here.
 */
const STAFF_CHECK_CAVEAT =
  "check_booking_time is not available over MCP: say a specific time can't be confirmed here, and that staff can check it in the dashboard.";
const NEEDS_STAFF_CHECK_CAVEAT: ReadonlySet<string> = new Set([
  "check_availability",
  "explain_availability",
]);

export const MCP_TOOL_NAMES = ["list_venues", ...VENUE_TOOL_NAMES] as const;

/** `headers` ride on every call of the returned client (the audit's `Mbe-Tool`, `Mbe-Confirm-Nonce`). */
export type McpApiFactory = (token: string, headers?: Record<string, string>) => ApiClient;

export interface McpRoutesOptions {
  /** Builds the reservations API client for a token (tests inject a mock). */
  readonly createApi?: McpApiFactory;
  readonly rateLimit?: { readonly max: number; readonly timeWindow: string };
  /**
   * Browser origins allowed to call the endpoint. None by default: a request that
   * carries an `Origin` header and is not listed here gets 403 (DNS-rebinding
   * guard the transport spec requires). Clients without an `Origin` are unaffected.
   */
  readonly allowedOrigins?: readonly string[];
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Under /api/gen, the prefix edge and ingress already route to the agent service. */
export const MCP_PATH = "/api/gen/mcp";
const WWW_AUTHENTICATE = 'Bearer realm="mbe-mcp"';
/**
 * The shape reservations' access-token service mints (the prefix, then 32 random
 * bytes in base64url). Nothing else is forwarded.
 */
const PAT_SHAPE = /^mbe_pat_[A-Za-z0-9_-]{43}$/;
const SILENT_LOG = { info() {}, error() {}, warn() {}, debug() {} } as unknown as FastifyBaseLogger;

const defaultCreateApi: McpApiFactory = (token, headers) =>
  createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
    ...(headers ? { defaultHeaders: headers } : {}),
  });

const text = mcpResult;

/** A fresh MCP server over `api`: the six read tools, plus the write tools when `write` is given. */
function createMcpServer(
  api: ApiClient,
  log: FastifyBaseLogger,
  tokenId: string,
  write?: { readonly token: string; readonly createApi: McpApiFactory }
): McpServer {
  const server = new McpServer({ name: "mbe-venues", version: "1.0.0" });

  server.registerTool(
    "list_venues",
    {
      title: mcpToolTitle("list_venues"),
      description: "List the venues you belong to. Use a venue's id as venueId in the other tools.",
      inputSchema: z.object({}).strict(),
      annotations: READ_ONLY,
    },
    async () => {
      const call = startMcpCall(log, { tool: "list_venues", tokenId });
      try {
        const { data } = await api.venues.list({ limit: 100 });
        call.end("ok");
        return text({
          venues: data.map((v) => ({ id: v.id, name: v.name, ianaTimezone: v.ianaTimezone })),
        });
      } catch (err) {
        captureMcpToolError(err, "list_venues");
        const refusal = refusalOf(err);
        call.end(refusal ? "refused" : "error");
        return text({ error: refusal?.detail ?? "Couldn't read your venues right now." }, true);
      }
    }
  );

  // Schemas come from the chat's own tools, so the two surfaces cannot drift.
  const templates = createAgentTools(SILENT_LOG, api);
  for (const name of VENUE_TOOL_NAMES) {
    const template = templates[name];
    const shape = (template?.inputSchema as z.ZodObject<z.ZodRawShape> | undefined)?.shape;
    if (!template || !shape) throw new Error(`MCP tool ${name} has no input schema`);
    server.registerTool(
      name,
      {
        title: mcpToolTitle(name),
        description: `${template.description ?? name} ${NEEDS_STAFF_CHECK_CAVEAT.has(name) ? `${STAFF_CHECK_CAVEAT} ` : ""}Takes the venueId from list_venues.`,
        inputSchema: z.object({ venueId: z.string().min(1).max(64), ...shape }).strict(),
        annotations: READ_ONLY,
      },
      async (args: Record<string, unknown>) => {
        const { venueId, ...input } = args as { venueId: string } & Record<string, unknown>;
        const call = startMcpCall(log, { tool: name, tokenId, venueId });
        let timeZone: string;
        try {
          timeZone = (await api.venues.get(venueId)).ianaTimezone;
        } catch (err) {
          captureMcpToolError(err, name, venueId);
          const refusal = refusalOf(err);
          call.end(refusal ? "refused" : "error");
          if (refusal) return text({ error: refusal.detail }, true);
          return text({ error: "Couldn't reach the venue right now. Try again shortly." }, true);
        }
        try {
          const tool = createAgentTools(log, api, { venueId, timeZone })[name];
          const result = await (
            tool?.execute as ((i: unknown, o: unknown) => Promise<unknown>) | undefined
          )?.(input, { toolCallId: `mcp-${name}`, messages: [], context: undefined });
          // A tool answers a failure as `{ error }`; `refused: true` marks the API's own refusal, so an
          // error without it is an outage and must not be logged as a refusal.
          const failed = typeof result === "object" && result !== null && "error" in result;
          call.end(
            failed
              ? (result as { refused?: unknown }).refused === true
                ? "refused"
                : "error"
              : "ok"
          );
          return text(projectMcpResult(name, result));
        } catch (err) {
          call.end("error");
          throw err;
        }
      }
    );
  }
  if (write) {
    registerWriteTools(server, {
      accessToken: write.token,
      createApi: (headers) => write.createApi(write.token, headers),
      api,
      log,
      tokenId,
    });
  }
  return server;
}

/** Whether the token carries the write scope. Anything unreadable counts as read-only. */
async function isWriteScoped(api: ApiClient): Promise<boolean> {
  try {
    return (await api.accessTokens.current()).write === true;
  } catch {
    return false;
  }
}

const unauthorized = (reply: FastifyReply, detail: string) =>
  reply
    .code(401)
    .header("WWW-Authenticate", WWW_AUTHENTICATE)
    .send(createProblemDetails(401, "Unauthorized", detail));

export const mcpRoutes: FastifyPluginAsync<McpRoutesOptions> = async (fastify, options) => {
  const createApi = options.createApi ?? defaultCreateApi;
  const limit = options.rateLimit ?? { max: 60, timeWindow: "1 minute" };
  const tokenOf = (header: string | undefined) =>
    header?.startsWith("Bearer ") ? header.slice(7).trim() : "";

  // Per token, enforced by hand: the key is only known once the header is read.
  const tokenLimiter = fastify.createRateLimit({
    max: limit.max,
    timeWindow: limit.timeWindow,
    keyGenerator: (request) =>
      createHash("sha256").update(tokenOf(request.headers.authorization)).digest("hex"),
  });

  // Per client IP, for refused tokens: each made-up token would otherwise get a
  // fresh per-token bucket and a trip to the reservations API. A slot is taken
  // before that trip and refunded unless refused, so a burst cannot slip past.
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

  const allowedOrigins = new Set(options.allowedOrigins ?? []);

  fastify.post(MCP_PATH, async (request, reply) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return reply
        .code(403)
        .send(createProblemDetails(403, "Forbidden", "This origin is not allowed."));
    }
    const token = tokenOf(request.headers.authorization);
    if (!PAT_SHAPE.test(token)) {
      return unauthorized(reply, "A personal access token is required.");
    }

    const rate = await tokenLimiter(request);
    if (!rate.isAllowed && rate.isExceeded) return tooMany(reply, rate.ttlInSeconds);

    const slot = await refusedLimiter(request);
    const refund = () => refusedLimiter(request, { refund: true });
    if (!slot.isAllowed && slot.isExceeded) {
      await refund();
      return tooMany(reply, slot.ttlInSeconds);
    }

    const api = createApi(token);
    try {
      await api.venues.list({ limit: 1 });
    } catch (err) {
      const status = refusalOf(err)?.status;
      if (status === 401 || status === 403) {
        return unauthorized(reply, "The personal access token is invalid, expired or revoked.");
      }
      await refund();
      request.log.error({ status }, "mcp token check failed");
      return reply
        .code(503)
        .send(
          createProblemDetails(503, "Service Unavailable", "Couldn't verify the token right now.")
        );
    }

    await refund();

    // Stateless: a fresh server and transport per request, answered as plain JSON.
    const write = (await isWriteScoped(api)) ? { token, createApi } : undefined;
    const server = createMcpServer(api, request.log, mcpTokenId(token), write);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    reply.hijack();
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  });

  // Stateless server: no standalone SSE stream and no session to delete.
  const notAllowed = async (_request: unknown, reply: FastifyReply) =>
    reply
      .code(405)
      .header("Allow", "POST")
      .send(
        createProblemDetails(405, "Method Not Allowed", "This MCP endpoint only accepts POST.")
      );
  fastify.get(MCP_PATH, notAllowed);
  fastify.delete(MCP_PATH, notAllowed);
};
