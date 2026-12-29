/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
// eslint-disable-next-line no-restricted-imports -- reads the venue as the caller, to prove they can access it
import { createApiClient } from "@mbe/api-client";
import {
  NUDGE_SIGNALS,
  PreServiceNudgeDismissRequestSchema,
  PreServiceNudgeReenableRequestSchema,
  createProblemDetails,
  type AvailabilityConfigV2,
} from "@mbe/types";
import { computePreServiceNudges, type NudgeReservation } from "../services/pre-service-nudges.js";
import {
  prismaPreServiceNudgeRepository,
  type PreServiceNudgeRepository,
} from "../services/pre-service-nudge-repository.js";
import { agentApiOrigin } from "./gen-agent.js";
import { readsVenue } from "./chat-conversations.js";
import { todayIn } from "./gen-tool-support.js";

/**
 * Pre-service nudges (#12054): overbooking, VIP arrivals and 86'd items for the venue's next
 * service, computed on demand and only before it starts. The data comes from the platform APIs
 * with the caller's own token; a venue the caller cannot read answers 404 like a missing one.
 */

const API_PREFIX = "/api";
const PREFIX = `${API_PREFIX}/gen/pre-service-nudges`;
const RATE_LIMIT = { max: 600, timeWindow: "1 hour" } as const;

/** What the signals are computed from, minus the stored dismissals. */
export interface NudgeSource {
  readonly timezone: string;
  readonly config: AvailabilityConfigV2;
  readonly reservations: readonly NudgeReservation[];
  readonly soldOutItemCount: number;
  readonly soldOutMenuId?: string | null;
}

export interface PreServiceNudgeRouteOptions {
  readonly repository?: PreServiceNudgeRepository;
  /** Test seam: whether the caller's token can read the venue. */
  readonly canAccessVenue?: (token: string | null, venueId: string) => Promise<boolean>;
  /** Test seam: the venue's hours, tonight's bookings and sold-out items, read as the caller. */
  readonly loadSource?: (token: string | null, venueId: string, now: Date) => Promise<NudgeSource>;
  readonly now?: () => Date;
}

const listQuery = z.object({ venueId: z.string().min(1).max(64) });

/** Declared for the route contract (ADR-068); the handlers still parse with zod. */
const VENUE_ID = { type: "string", minLength: 1, maxLength: 64 } as const;
const SIGNAL = { type: "string", enum: [...NUDGE_SIGNALS] } as const;
const LIST_SCHEMA = {
  querystring: { type: "object", properties: { venueId: VENUE_ID }, required: ["venueId"] },
} as const;
const DISMISS_SCHEMA = {
  body: {
    type: "object",
    properties: {
      venueId: VENUE_ID,
      signal: SIGNAL,
      serviceKey: { type: "string", minLength: 1, maxLength: 128 },
    },
    required: ["venueId", "signal", "serviceKey"],
  },
} as const;
const REENABLE_SCHEMA = {
  body: {
    type: "object",
    properties: { venueId: VENUE_ID, signal: SIGNAL },
    required: ["venueId", "signal"],
  },
} as const;

export async function loadSourceAsCaller(
  token: string | null,
  venueId: string,
  now: Date
): Promise<NudgeSource> {
  const api = createApiClient({
    baseUrl: agentApiOrigin(process.env.API_BASE_URL),
    getAccessToken: () => token,
  });
  const { ianaTimezone } = await api.venues.get(venueId);
  const [{ config }, briefing, menus] = await Promise.all([
    api.availability.getConfigV2(venueId),
    api.briefing.list({ venueId, date: todayIn(ianaTimezone, now) }),
    api.menus.list(venueId),
  ]);
  const active = menus.filter((m) => m.status === "ACTIVE");
  const detailed = await Promise.all(active.map((m) => api.menus.getById(venueId, m.id)));
  const soldOutMenu = detailed.find((m) =>
    m.sections.some((s) => s.items.some((item) => item.status === "SOLD_OUT"))
  );
  // By name: a dish on the lunch and dinner menus is one dish.
  const soldOutItemCount = new Set(
    detailed
      .flatMap((m) => m.sections.flatMap((s) => s.items))
      .filter((item) => item.status === "SOLD_OUT")
      .map((item) => item.name.trim().toLowerCase())
  ).size;
  return {
    timezone: ianaTimezone,
    config,
    reservations: briefing.map((e) => ({
      id: e.id,
      startTime: e.startTime,
      partySize: e.partySize,
      status: e.status,
      guest: e.guest ? { tags: e.guest.tags } : null,
    })),
    soldOutItemCount,
    soldOutMenuId: soldOutMenu?.id ?? null,
  };
}

export const preServiceNudgeRoutes: FastifyPluginAsync<PreServiceNudgeRouteOptions> = async (
  fastify,
  options
) => {
  const repo = options.repository ?? prismaPreServiceNudgeRepository;
  const canAccessVenue = options.canAccessVenue ?? readsVenue;
  const loadSource = options.loadSource ?? loadSourceAsCaller;
  const now = options.now ?? (() => new Date());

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
  const canRead = (request: FastifyRequest, venueId: string) =>
    request.user?.id ? canAccessVenue(token(request), venueId) : Promise.resolve(false);

  fastify.get(
    PREFIX,
    { preValidation, preHandler, schema: LIST_SCHEMA },
    async (request, reply) => {
      const q = listQuery.safeParse(request.query);
      if (!q.success) return reply.code(400).send(bad(request, q.error));
      const { venueId } = q.data;
      if (!(await canRead(request, venueId))) return reply.code(404).send();
      const at = now();
      const source = await loadSource(token(request), venueId, at);
      // The service key comes from the schedule alone, so stored state is read for it first.
      const probe = computePreServiceNudges({
        ...source,
        now: at,
        suppressed: new Set(),
        dismissed: new Set(),
      });
      if (probe.serviceKey === null) {
        const { suppressed } = await repo.state(venueId, "none");
        return {
          success: true,
          data: { serviceKey: null, nudges: [], suppressedSignals: [...suppressed] },
          error: null,
        };
      }
      const { dismissed, suppressed } = await repo.state(venueId, probe.serviceKey);
      const { serviceKey, nudges } = computePreServiceNudges({
        ...source,
        now: at,
        suppressed,
        dismissed,
      });
      if (serviceKey !== null) {
        await repo.recordShown(
          venueId,
          serviceKey,
          nudges.map((n) => n.signal)
        );
      }
      request.log.info({ venueId, count: nudges.length }, "pre-service nudges listed");
      return {
        success: true,
        data: { serviceKey, nudges, suppressedSignals: [...suppressed] },
        error: null,
      };
    }
  );

  fastify.post(
    `${PREFIX}/dismiss`,
    { preValidation, preHandler, schema: DISMISS_SCHEMA },
    async (request, reply) => {
      const body = PreServiceNudgeDismissRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(bad(request, body.error));
      const { venueId, signal, serviceKey } = body.data;
      if (!(await canRead(request, venueId))) return reply.code(404).send();
      const { suppressed } = await repo.dismiss(venueId, signal, serviceKey);
      request.log.info({ venueId, signal, suppressed }, "pre-service nudge dismissed");
      return { success: true, data: { suppressed }, error: null };
    }
  );

  fastify.post(
    `${PREFIX}/reenable`,
    { preValidation, preHandler, schema: REENABLE_SCHEMA },
    async (request, reply) => {
      const body = PreServiceNudgeReenableRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(bad(request, body.error));
      const { venueId, signal } = body.data;
      if (!(await canRead(request, venueId))) return reply.code(404).send();
      await repo.reenable(venueId, signal);
      request.log.info({ venueId, signal }, "pre-service nudge signal re-enabled");
      return { success: true, data: null, error: null };
    }
  );
};
