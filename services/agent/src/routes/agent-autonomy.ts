/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import {
  AUTONOMY_ALL_LEVELS,
  AUTONOMY_TASK_TYPES,
  type AutonomyLiveLevel,
  type AutonomyTaskType,
} from "../services/agent-autonomy-policy.js";
import {
  prismaAgentAutonomyRepository,
  type AgentAutonomyRepository,
} from "../services/agent-autonomy-repository.js";
import { readsVenue } from "./chat-conversations.js";

/**
 * Per-task chat autonomy preferences (#12056). Author- and venue-scoped: another
 * venue or unknown venue answers 404 with no body. Rejects deferred `autonomous`
 * tier with 422 Problem Details.
 */
const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/autonomy`;
const RATE_LIMIT = { max: 300, timeWindow: "1 hour" } as const;

export interface AgentAutonomyRouteOptions {
  readonly repository?: AgentAutonomyRepository;
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
}

const venueIdSchema = z.string().min(1).max(64);
const venueQuerySchema = z.object({ venueId: venueIdSchema });
const levelSchema = z.enum(AUTONOMY_ALL_LEVELS);
const settingsPatchSchema = z
  .object({
    reservations: levelSchema.optional(),
    availability: levelSchema.optional(),
    menus: levelSchema.optional(),
    guests: levelSchema.optional(),
    settings: levelSchema.optional(),
  })
  .strict();

const putBodySchema = z.object({
  venueId: venueIdSchema,
  settings: settingsPatchSchema,
});

const VENUE_QUERY_JSON_SCHEMA = {
  type: "object",
  properties: { venueId: { type: "string", minLength: 1, maxLength: 64 } },
  required: ["venueId"],
} as const;

const PUT_BODY_JSON_SCHEMA = {
  type: "object",
  properties: {
    venueId: { type: "string", minLength: 1, maxLength: 64 },
    settings: {
      type: "object",
      properties: Object.fromEntries(
        AUTONOMY_TASK_TYPES.map((task) => [
          task,
          { type: "string", enum: [...AUTONOMY_ALL_LEVELS] },
        ])
      ),
      additionalProperties: false,
    },
  },
  required: ["venueId", "settings"],
} as const;

export const agentAutonomyRoutes: FastifyPluginAsync<AgentAutonomyRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaAgentAutonomyRepository;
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
      const settings = await repo.get(userId, q.data.venueId);
      return { success: true, data: settings, error: null };
    }
  );

  fastify.put(
    PREFIX,
    { preValidation, preHandler, schema: { body: PUT_BODY_JSON_SCHEMA } },
    async (request, reply) => {
      const body = putBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(bad(request, body.error));
      const userId = await caller(request, body.data.venueId);
      if (!userId) return reply.code(404).send();

      const deferredTasks = AUTONOMY_TASK_TYPES.filter(
        (task) => body.data.settings[task] === "autonomous"
      );
      if (deferredTasks.length > 0) {
        return reply
          .code(422)
          .send(
            createProblemDetails(
              422,
              "Unprocessable Entity",
              "Autonomous mode is not enabled yet. Choose Observe, Propose, or Confirm.",
              request.url
            )
          );
      }

      const liveUpdates: Partial<Record<AutonomyTaskType, AutonomyLiveLevel>> = {};
      for (const task of AUTONOMY_TASK_TYPES) {
        const level = body.data.settings[task];
        if (level && level !== "autonomous") {
          liveUpdates[task] = level;
        }
      }

      const updated = await repo.setMany(userId, body.data.venueId, liveUpdates);
      request.log.info({ tasks: Object.keys(liveUpdates) }, "agent autonomy settings updated");
      return { success: true, data: updated, error: null };
    }
  );
};
