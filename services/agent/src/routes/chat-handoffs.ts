/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import {
  prismaChatHandoffRepository,
  type ChatHandoffRepository,
} from "../services/chat-handoff-repository.js";
import { readsVenue } from "./chat-conversations.js";

/**
 * Staff-to-staff chat handoffs (#12606, #12857). Venue-scoped via `readsVenue`.
 * Ids and status transitions are the only things logged; reason, summary, note,
 * and pendingActions are never logged.
 */
const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/handoffs`;
const RATE_LIMIT = { max: 200, timeWindow: "1 hour" } as const;

export interface ChatHandoffRouteOptions {
  readonly repository?: ChatHandoffRepository;
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
}

const venueIdSchema = z.string().min(1).max(64);
const idParamsSchema = z.object({ id: z.string().min(1).max(64) });
const listQuerySchema = z.object({
  venueId: venueIdSchema,
  status: z.enum(["open", "claimed", "resolved"]).optional(),
});
const venueQuerySchema = z.object({ venueId: venueIdSchema });
const createBodySchema = z.object({
  venueId: venueIdSchema,
  recipientId: z.string().min(1).max(128).nullable().optional(),
  recipientLabel: z.string().trim().min(1).max(120).nullable().optional(),
  reason: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(2000),
  suggestedNextStep: z.string().trim().min(1).max(500),
  note: z.string().trim().max(1000).nullable().optional(),
  pendingActions: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
});
const updateBodySchema = z.object({
  action: z.enum(["claim", "resolve"]),
});

const LIST_QUERY_JSON_SCHEMA = {
  type: "object",
  properties: {
    venueId: { type: "string", minLength: 1, maxLength: 64 },
    status: { type: "string", enum: ["open", "claimed", "resolved"] },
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
    recipientId: { type: ["string", "null"], maxLength: 128 },
    recipientLabel: { type: ["string", "null"], maxLength: 120 },
    reason: { type: "string", minLength: 1, maxLength: 240 },
    summary: { type: "string", minLength: 1, maxLength: 2000 },
    suggestedNextStep: { type: "string", minLength: 1, maxLength: 500 },
    note: { type: ["string", "null"], maxLength: 1000 },
    pendingActions: { type: "array", items: { type: "string", maxLength: 200 }, maxItems: 10 },
  },
  required: ["venueId", "reason", "summary", "suggestedNextStep"],
} as const;

const UPDATE_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["claim", "resolve"] },
  },
  required: ["action"],
} as const;

export const chatHandoffRoutes: FastifyPluginAsync<ChatHandoffRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaChatHandoffRepository;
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
      const handoffs = await repo.list(q.data.venueId, q.data.status);
      request.log.info({ count: handoffs.length }, "chat handoffs listed");
      return { success: true, data: handoffs, error: null };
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
      const created = await repo.create({
        venueId: body.data.venueId,
        fromUserId: userId,
        toUserId: body.data.recipientId ?? null,
        toLabel: body.data.recipientLabel ?? null,
        reason: body.data.reason,
        summary: body.data.summary,
        suggestedNextStep: body.data.suggestedNextStep,
        note: body.data.note ?? null,
        pendingActions: body.data.pendingActions,
      });
      request.log.info({ handoffId: created.id }, "chat handoff created");
      return reply.code(201).send({ success: true, data: created, error: null });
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
      const updated =
        body.data.action === "claim"
          ? await repo.claim(q.data.venueId, params.data.id, userId)
          : await repo.resolve(q.data.venueId, params.data.id, userId);
      if (!updated) return reply.code(404).send();
      request.log.info({ handoffId: updated.id, status: updated.status }, "chat handoff updated");
      return { success: true, data: updated, error: null };
    }
  );
};
