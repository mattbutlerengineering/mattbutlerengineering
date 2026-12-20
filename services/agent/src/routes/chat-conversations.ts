/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
// eslint-disable-next-line no-restricted-imports -- reads the venue as the caller, to prove they can access it
import { createApiClient } from "@mbe/api-client";
import { createProblemDetails } from "@mbe/types";
import {
  prismaChatConversationRepository,
  type ChatConversationRepository,
} from "../services/chat-conversation-repository.js";
import { MAX_RECENT_ENTITIES, RecentEntitySchema } from "../services/chat-recent-entities.js";
import { agentApiOrigin } from "./gen-agent.js";

/**
 * Saved chat threads (#12061). Author-only: another user's, another venue's or an unknown
 * id answers 404 with no body, so a probe learns nothing. Ids and counts are the only
 * things logged; message text and titles never are.
 */

const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/conversations`;
const RATE_LIMIT = { max: 600, timeWindow: "1 hour" } as const;
const MAX_CONTENT_BYTES = 32 * 1024;

export interface ChatConversationRouteOptions {
  readonly repository?: ChatConversationRepository;
  /** Test seam: whether the caller's token can read the venue. */
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
  /** Test seam: whether the caller's token shows them as an owner of the venue. */
  readonly isVenueOwner?: (token: string | null, venueId: string) => Promise<boolean>;
}

const venueId = z.string().min(1).max(64);
const idParams = z.object({ id: z.string().min(1).max(64) });
const keyParams = idParams.extend({ key: z.string().min(1).max(128) });
const listQuery = z.object({
  venueId,
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const readQuery = z.object({
  venueId,
  before: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const venueQuery = z.object({ venueId });
const messageBody = z.object({
  venueId,
  role: z.enum(["user", "assistant"]),
  content: z.string().max(MAX_CONTENT_BYTES),
  toolState: z.unknown().optional(),
  proposalState: z.literal("pending").optional(),
  recentEntities: z.array(RecentEntitySchema).max(MAX_RECENT_ENTITIES).optional(),
});
const proposalBody = z.object({
  venueId,
  state: z.enum(["confirmed", "cancelled", "unconfirmed"]),
});

export async function readsVenue(token: string | null, id: string): Promise<boolean> {
  if (!token) return false;
  const api = createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
  });
  try {
    await api.venues.get(id);
    return true;
  } catch {
    return false;
  }
}

/** Declared for the route contract (ADR-068); the handler still parses with zod. */
const PURGE_SCHEMA = {
  params: {
    type: "object",
    properties: { id: { type: "string", minLength: 1, maxLength: 64 } },
    required: ["id"],
  },
  querystring: {
    type: "object",
    properties: { venueId: { type: "string", minLength: 1, maxLength: 64 } },
    required: ["venueId"],
  },
} as const;

/** The caller's own membership row at the venue, read with their token: true only for an `owner`. */
async function ownsVenue(token: string | null, id: string): Promise<boolean> {
  if (!token) return false;
  const api = createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
  });
  try {
    const team = await api.venueTeam.get(id);
    return team.members.some((m) => m.isViewer && m.isOwner);
  } catch {
    return false;
  }
}

export const chatConversationRoutes: FastifyPluginAsync<ChatConversationRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaChatConversationRepository;
  const canAccessVenue = options.canAccessVenue ?? readsVenue;
  const isVenueOwner = options.isVenueOwner ?? ownsVenue;

  const limiter = fastify.createRateLimit({
    ...RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
  });
  const enforceUserLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const limit = await limiter(request);
    if (limit.isAllowed || !limit.isExceeded) return;
    reply.header("Retry-After", limit.ttlInSeconds);
    return reply
      .code(429)
      .send(createProblemDetails(429, "Too Many Requests", "Slow down and try again shortly."));
  };
  const preHandler = [requireAuth, enforceUserLimit];

  const token = (request: FastifyRequest) => {
    const header = request.headers.authorization;
    return header?.startsWith("Bearer ") ? header.slice(7) : null;
  };
  const bad = (request: FastifyRequest, error: z.ZodError) =>
    createProblemDetails(
      400,
      "Bad Request",
      error.issues.map((issue) => issue.message).join(" "),
      request.url
    );
  /** The caller, or undefined when their venue is not readable (then the route answers 404). */
  const caller = async (request: FastifyRequest, venue: string) => {
    const userId = request.user?.id;
    if (!userId || !(await canAccessVenue(token(request), venue))) return undefined;
    return userId;
  };

  fastify.get(PREFIX, { preHandler }, async (request, reply) => {
    const q = listQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send(bad(request, q.error));
    const userId = await caller(request, q.data.venueId);
    if (!userId) return reply.code(404).send();
    const rows = await repo.list(userId, q.data.venueId, {
      cursor: q.data.cursor ? new Date(q.data.cursor) : undefined,
      limit: q.data.limit,
    });
    request.log.info({ count: rows.length }, "chat conversations listed");
    return { success: true, data: rows, error: null };
  });

  fastify.post(PREFIX, { preHandler }, async (request, reply) => {
    const body = venueQuery.safeParse(request.body);
    if (!body.success) return reply.code(400).send(bad(request, body.error));
    const userId = await caller(request, body.data.venueId);
    if (!userId) return reply.code(404).send();
    const { id } = await repo.create(userId, body.data.venueId);
    request.log.info({ conversationId: id }, "chat conversation created");
    return reply.code(201).send({ success: true, data: { id }, error: null });
  });

  fastify.get(`${PREFIX}/:id`, { preHandler }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const q = readQuery.safeParse(request.query);
    if (!params.success || !q.success) {
      return reply.code(400).send(bad(request, (params.success ? q : params).error!));
    }
    const userId = await caller(request, q.data.venueId);
    if (!userId) return reply.code(404).send();
    const found = await repo.get(
      { id: params.data.id, userId, venueId: q.data.venueId },
      { before: q.data.before, limit: q.data.limit }
    );
    if (!found) return reply.code(404).send();
    request.log.info(
      { conversationId: found.id, count: found.messages.length },
      "chat conversation read"
    );
    return { success: true, data: found, error: null };
  });

  fastify.put(`${PREFIX}/:id/messages/:key`, { preHandler }, async (request, reply) => {
    const params = keyParams.safeParse(request.params);
    const body = messageBody.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send(bad(request, (params.success ? body : params).error!));
    }
    const { venueId: venue, ...message } = body.data;
    if (Buffer.byteLength(message.content) > MAX_CONTENT_BYTES) {
      return reply
        .code(400)
        .send(createProblemDetails(400, "Bad Request", "Message is too long.", request.url));
    }
    const userId = await caller(request, venue);
    if (!userId) return reply.code(404).send();
    const result = await repo.append(
      { id: params.data.id, userId, venueId: venue },
      params.data.key,
      message
    );
    if (result === "not-found") return reply.code(404).send();
    if (result === "full") {
      return reply
        .code(409)
        .send(createProblemDetails(409, "Conflict", "This conversation is full.", request.url));
    }
    request.log.info({ conversationId: params.data.id }, "chat message stored");
    return { success: true, data: null, error: null };
  });

  fastify.patch(`${PREFIX}/:id/messages/:key/proposal`, { preHandler }, async (request, reply) => {
    const params = keyParams.safeParse(request.params);
    const body = proposalBody.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send(bad(request, (params.success ? body : params).error!));
    }
    const userId = await caller(request, body.data.venueId);
    if (!userId) return reply.code(404).send();
    const result = await repo.setProposal(
      { id: params.data.id, userId, venueId: body.data.venueId },
      params.data.key,
      body.data.state
    );
    if (result === "not-found") return reply.code(404).send();
    if (result === "conflict") {
      return reply
        .code(409)
        .send(
          createProblemDetails(
            409,
            "Conflict",
            "This proposal already has an outcome.",
            request.url
          )
        );
    }
    return { success: true, data: null, error: null };
  });

  fastify.delete(`${PREFIX}/:id`, { preHandler }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const q = venueQuery.safeParse(request.query);
    if (!params.success || !q.success) {
      return reply.code(400).send(bad(request, (params.success ? q : params).error!));
    }
    const userId = await caller(request, q.data.venueId);
    if (!userId) return reply.code(404).send();
    const removed = await repo.remove({ id: params.data.id, userId, venueId: q.data.venueId });
    if (!removed) return reply.code(404).send();
    request.log.info({ conversationId: params.data.id }, "chat conversation deleted");
    return reply.code(204).send();
  });

  // Venue-owner purge: crosses users inside one venue only. The role comes from the caller's own
  // token, never a request field; anyone else (the author included) gets the same bare 404.
  fastify.delete(
    `${PREFIX}/:id/purge`,
    { preHandler, schema: PURGE_SCHEMA },
    async (request, reply) => {
      const params = idParams.safeParse(request.params);
      const q = venueQuery.safeParse(request.query);
      if (!params.success || !q.success) {
        return reply.code(400).send(bad(request, (params.success ? q : params).error!));
      }
      const userId = await caller(request, q.data.venueId);
      if (!userId || !(await isVenueOwner(token(request), q.data.venueId))) {
        return reply.code(404).send();
      }
      const purged = await repo.purgeAsOwner({
        id: params.data.id,
        venueId: q.data.venueId,
        purgedByUserId: userId,
      });
      if (!purged) return reply.code(404).send();
      request.log.info({ conversationId: params.data.id }, "chat conversation purged by owner");
      return reply.code(204).send();
    }
  );
};
