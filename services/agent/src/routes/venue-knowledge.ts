/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import {
  MAX_KNOWLEDGE_CONTENT_CHARS,
  MAX_KNOWLEDGE_ENTRIES_PER_VENUE,
  MAX_KNOWLEDGE_SEARCH_LIMIT,
  MAX_KNOWLEDGE_TITLE_CHARS,
  VENUE_KNOWLEDGE_AUDIENCES,
  VENUE_KNOWLEDGE_CATEGORIES,
  prismaVenueKnowledgeRepository,
  type VenueKnowledgeRepository,
} from "../services/venue-knowledge.js";
import { readsVenue } from "./chat-conversations.js";

/**
 * Shared Venue Knowledge Base CRUD + search routes (#12946).
 * Venue-scoped via caller token verification (`readsVenue`) AND ADR-026 Postgres RLS.
 * Only ids, counts, audience, and category are logged; entry title and content are never logged.
 */
const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/knowledge`;
const RATE_LIMIT = { max: 300, timeWindow: "1 hour" } as const;

export interface VenueKnowledgeRouteOptions {
  readonly repository?: VenueKnowledgeRepository;
  /** Test seam: whether the caller's token can access the venue. */
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
}

const venueIdSchema = z.string().min(1).max(64);
const idParamsSchema = z.object({ id: z.string().min(1).max(64) });
const audienceSchema = z.enum(VENUE_KNOWLEDGE_AUDIENCES);
const categorySchema = z.enum(VENUE_KNOWLEDGE_CATEGORIES);
const titleSchema = z.string().trim().min(1).max(MAX_KNOWLEDGE_TITLE_CHARS);
const contentSchema = z.string().trim().min(1).max(MAX_KNOWLEDGE_CONTENT_CHARS);

const listQuerySchema = z.object({
  venueId: venueIdSchema,
  audience: audienceSchema.optional(),
  category: categorySchema.optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_KNOWLEDGE_SEARCH_LIMIT).optional(),
});

const venueQuerySchema = z.object({ venueId: venueIdSchema });

const createBodySchema = z.object({
  venueId: venueIdSchema,
  audience: audienceSchema.default("staff_only"),
  category: categorySchema.default("policy"),
  title: titleSchema,
  content: contentSchema,
  pinned: z.boolean().optional().default(false),
});

const updateBodySchema = z
  .object({
    audience: audienceSchema.optional(),
    category: categorySchema.optional(),
    title: titleSchema.optional(),
    content: contentSchema.optional(),
    pinned: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.audience !== undefined ||
      data.category !== undefined ||
      data.title !== undefined ||
      data.content !== undefined ||
      data.pinned !== undefined,
    { message: "At least one field must be provided to update." }
  );

const LIST_QUERY_JSON_SCHEMA = {
  type: "object",
  properties: {
    venueId: { type: "string", minLength: 1, maxLength: 64 },
    audience: { type: "string", enum: [...VENUE_KNOWLEDGE_AUDIENCES] },
    category: { type: "string", enum: [...VENUE_KNOWLEDGE_CATEGORIES] },
    q: { type: "string", maxLength: 200 },
    limit: { type: "integer", minimum: 1, maximum: MAX_KNOWLEDGE_SEARCH_LIMIT },
  },
  required: ["venueId"],
} as const;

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
    audience: { type: "string", enum: [...VENUE_KNOWLEDGE_AUDIENCES] },
    category: { type: "string", enum: [...VENUE_KNOWLEDGE_CATEGORIES] },
    title: { type: "string", minLength: 1, maxLength: MAX_KNOWLEDGE_TITLE_CHARS },
    content: { type: "string", minLength: 1, maxLength: MAX_KNOWLEDGE_CONTENT_CHARS },
    pinned: { type: "boolean" },
  },
  required: ["venueId", "title", "content"],
} as const;

const UPDATE_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    audience: { type: "string", enum: [...VENUE_KNOWLEDGE_AUDIENCES] },
    category: { type: "string", enum: [...VENUE_KNOWLEDGE_CATEGORIES] },
    title: { type: "string", minLength: 1, maxLength: MAX_KNOWLEDGE_TITLE_CHARS },
    content: { type: "string", minLength: 1, maxLength: MAX_KNOWLEDGE_CONTENT_CHARS },
    pinned: { type: "boolean" },
  },
} as const;

export const venueKnowledgeRoutes: FastifyPluginAsync<VenueKnowledgeRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaVenueKnowledgeRepository;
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
    { preValidation, preHandler, schema: { querystring: LIST_QUERY_JSON_SCHEMA } },
    async (request, reply) => {
      const q = listQuerySchema.safeParse(request.query);
      if (!q.success) return reply.code(400).send(bad(request, q.error));
      const userId = await caller(request, q.data.venueId);
      if (!userId) return reply.code(404).send();

      const searchTerm = q.data.q?.trim();
      const entries = searchTerm
        ? await repo.search(q.data.venueId, searchTerm, {
            audience: q.data.audience,
            category: q.data.category,
            limit: q.data.limit,
          })
        : await repo.list(q.data.venueId, {
            audience: q.data.audience,
            category: q.data.category,
            limit: q.data.limit,
          });
      request.log.info(
        { count: entries.length, audience: q.data.audience ?? "all" },
        "venue knowledge entries listed"
      );
      return { success: true, data: entries, error: null };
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

      const result = await repo.create(body.data.venueId, userId, {
        audience: body.data.audience,
        category: body.data.category,
        title: body.data.title,
        content: body.data.content,
        pinned: body.data.pinned,
      });
      if (!result.ok) {
        if (result.error === "limit_reached") {
          return reply
            .code(422)
            .send(
              createProblemDetails(
                422,
                "Unprocessable Entity",
                `A venue can store up to ${MAX_KNOWLEDGE_ENTRIES_PER_VENUE} knowledge entries.`,
                request.url
              )
            );
        }
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              "Knowledge entry title and content cannot be empty.",
              request.url
            )
          );
      }
      request.log.info(
        {
          entryId: result.entry.id,
          audience: result.entry.audience,
          category: result.entry.category,
        },
        "venue knowledge entry created"
      );
      return reply.code(201).send({ success: true, data: result.entry, error: null });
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

      const updated = await repo.update(q.data.venueId, params.data.id, body.data);
      if (!updated) return reply.code(404).send();
      request.log.info(
        { entryId: updated.id, audience: updated.audience, category: updated.category },
        "venue knowledge entry updated"
      );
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

      const removed = await repo.delete(q.data.venueId, params.data.id);
      if (!removed) return reply.code(404).send();
      request.log.info({ entryId: params.data.id }, "venue knowledge entry deleted");
      return reply.code(204).send();
    }
  );
};
