/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import {
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_NOTES_PER_SCOPE,
  prismaAgentMemoryRepository,
  type AgentMemoryRepository,
} from "../services/agent-memory-repository.js";
import { readsVenue } from "./chat-conversations.js";

/**
 * Staff chat memory notes (#12055, #12855). Author- and venue-scoped: another user's,
 * another venue's or an unknown id answers 404 with no body. Ids and counts are the
 * only things logged; note content is never logged.
 */
const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/memory`;
const RATE_LIMIT = { max: 300, timeWindow: "1 hour" } as const;

export interface AgentMemoryRouteOptions {
  readonly repository?: AgentMemoryRepository;
  /** Test seam: whether the caller's token can access the venue. */
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
}

const venueIdSchema = z.string().min(1).max(64);
const idParamsSchema = z.object({ id: z.string().min(1).max(64) });
const venueQuerySchema = z.object({ venueId: venueIdSchema });
const contentSchema = z.string().trim().min(1).max(MAX_MEMORY_CONTENT_CHARS);
const createBodySchema = z.object({
  venueId: venueIdSchema,
  content: contentSchema,
});
const updateBodySchema = z.object({
  content: contentSchema,
});

const VENUE_QUERY_JSON_SCHEMA = {
  type: "object",
  properties: { venueId: { type: "string", minLength: 1, maxLength: 64 } },
  required: ["venueId"],
} as const;

const ID_PARAMS_JSON_SCHEMA = {
  type: "object",
  properties: { id: { type: "string", minLength: 1, maxLength: 64 } },
  required: ["id"],
} as const;

const CREATE_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    venueId: { type: "string", minLength: 1, maxLength: 64 },
    content: { type: "string", minLength: 1, maxLength: MAX_MEMORY_CONTENT_CHARS },
  },
  required: ["venueId", "content"],
} as const;

const UPDATE_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    content: { type: "string", minLength: 1, maxLength: MAX_MEMORY_CONTENT_CHARS },
  },
  required: ["content"],
} as const;

export const agentMemoryRoutes: FastifyPluginAsync<AgentMemoryRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaAgentMemoryRepository;
  const canAccessVenue = options.canAccessVenue ?? readsVenue;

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
  const preValidation = requireAuth;
  const preHandler = enforceUserLimit;

  const tokenOf = (request: FastifyRequest) => {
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
  const caller = async (request: FastifyRequest, venueId: string) => {
    const userId = request.user?.id;
    if (!userId || !(await canAccessVenue(tokenOf(request), venueId))) return undefined;
    return userId;
  };

  fastify.get(
    PREFIX,
    { preValidation, preHandler, schema: { querystring: VENUE_QUERY_JSON_SCHEMA } },
    async (request, reply) => {
      const q = venueQuerySchema.safeParse(request.query);
      if (!q.success) return reply.code(400).send(bad(request, q.error));
      const userId = await caller(request, q.data.venueId);
      if (!userId) return reply.code(404).send();
      const notes = await repo.list(userId, q.data.venueId);
      request.log.info({ count: notes.length }, "agent memory notes listed");
      return { success: true, data: notes, error: null };
    }
  );

  fastify.post(
    PREFIX,
    { preValidation, preHandler, schema: { body: CREATE_BODY_JSON_SCHEMA } },
    async (request, reply) => {
      const body = createBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(bad(request, body.error));
      const userId = await caller(request, body.data.venueId);
      if (!userId) return reply.code(404).send();
      const result = await repo.create(userId, body.data.venueId, body.data.content);
      if (!result.ok) {
        if (result.error === "limit_reached") {
          return reply
            .code(422)
            .send(
              createProblemDetails(
                422,
                "Unprocessable Entity",
                `You can save up to ${MAX_MEMORY_NOTES_PER_SCOPE} memory notes per venue.`,
                request.url
              )
            );
        }
        return reply
          .code(400)
          .send(
            createProblemDetails(400, "Bad Request", "Memory note cannot be empty.", request.url)
          );
      }
      request.log.info({ noteId: result.note.id }, "agent memory note created");
      return reply.code(201).send({ success: true, data: result.note, error: null });
    }
  );

  fastify.patch(
    `${PREFIX}/:id`,
    {
      preValidation,
      preHandler,
      schema: {
        params: ID_PARAMS_JSON_SCHEMA,
        querystring: VENUE_QUERY_JSON_SCHEMA,
        body: UPDATE_BODY_JSON_SCHEMA,
      },
    },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send(bad(request, params.error));
      const q = venueQuerySchema.safeParse(request.query);
      if (!q.success) return reply.code(400).send(bad(request, q.error));
      const body = updateBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(bad(request, body.error));
      const userId = await caller(request, q.data.venueId);
      if (!userId) return reply.code(404).send();
      const updated = await repo.update(userId, q.data.venueId, params.data.id, body.data.content);
      if (!updated) return reply.code(404).send();
      request.log.info({ noteId: updated.id }, "agent memory note updated");
      return { success: true, data: updated, error: null };
    }
  );

  fastify.delete(
    `${PREFIX}/:id`,
    {
      preValidation,
      preHandler,
      schema: {
        params: ID_PARAMS_JSON_SCHEMA,
        querystring: VENUE_QUERY_JSON_SCHEMA,
      },
    },
    async (request, reply) => {
      const params = idParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send(bad(request, params.error));
      const q = venueQuerySchema.safeParse(request.query);
      if (!q.success) return reply.code(400).send(bad(request, q.error));
      const userId = await caller(request, q.data.venueId);
      if (!userId) return reply.code(404).send();
      const removed = await repo.delete(userId, q.data.venueId, params.data.id);
      if (!removed) return reply.code(404).send();
      request.log.info({ noteId: params.data.id }, "agent memory note deleted");
      return reply.code(204).send();
    }
  );
};
