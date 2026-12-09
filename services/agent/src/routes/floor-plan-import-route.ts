import type {
  FastifyPluginAsync,
  FastifyRequest,
  onRequestAsyncHookHandler,
  preHandlerAsyncHookHandler,
} from "fastify";
import { z } from "zod";
// eslint-disable-next-line no-restricted-imports -- the import calls the reservation API on behalf of the authenticated user, like gen-agent
import { createApiClient } from "@mbe/api-client";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import {
  IMPORT_MAX_BYTES,
  IMPORT_MEDIA_TYPES,
  importFloorPlanImage,
  type ImportFailureCode,
  type VisionClient,
} from "./floor-plan-image-import.js";
import { createAnthropicVisionClient } from "./floor-plan-vision-client.js";
import { agentApiOrigin } from "./gen-agent.js";
import type { ApiClient } from "./gen-tool-support.js";
import {
  getGenDailyCeilingUsd,
  getGenSpendToday,
  isSpendTrackingDegraded,
  secondsUntilNextWindow,
} from "../services/gen-spend-ceiling.js";

const API_PREFIX = "/api";
export const IMPORT_PATH = `${API_PREFIX}/gen/floor-plan-import`;

const QuerySchema = z.object({ venueId: z.string().min(1), floorPlanId: z.string().min(1) });

const STATUS: Record<ImportFailureCode, number> = {
  unsupported_type: 415,
  too_large: 413,
  empty: 400,
  not_an_image: 415,
  no_tables: 422,
  over_cost_cap: 422,
  unavailable: 503,
  proposal_refused: 422,
};

export interface FloorPlanImportDeps {
  /** Read per request: the flag stays off until the Owner records the vendor-terms answer (#10620). */
  readonly enabled: () => boolean;
  readonly vision: () => VisionClient;
  readonly api: (request: FastifyRequest) => ApiClient;
}

const defaultDeps: FloorPlanImportDeps = {
  enabled: () => process.env.FLOOR_PLAN_IMAGE_IMPORT_ENABLED === "true",
  vision: createAnthropicVisionClient,
  api: (request) => {
    const header = request.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    return createApiClient({
      baseUrl: agentApiOrigin(process.env.API_BASE_URL),
      getAccessToken: () => token,
    });
  },
};

/**
 * Upload a photo or sketch (raw PNG/JPEG/WebP body, 10 MB max) and get back a floor plan
 * proposal. Saves nothing and keeps nothing: the image is read from memory once.
 */
export function createFloorPlanImportRoutes(
  deps: FloorPlanImportDeps = defaultDeps
): FastifyPluginAsync {
  return async (fastify) => {
    for (const type of IMPORT_MEDIA_TYPES) {
      fastify.addContentTypeParser(
        type,
        { parseAs: "buffer", bodyLimit: IMPORT_MAX_BYTES },
        (_req, body, done) => done(null, body)
      );
    }
    const limiter = fastify.createRateLimit({
      max: 10,
      timeWindow: "1 hour",
      keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
    });

    const enforceEnabled: onRequestAsyncHookHandler = async (_request, reply) => {
      if (deps.enabled()) return;
      return reply
        .code(404)
        .send(createProblemDetails(404, "Not Found", "Floor plan image import is not enabled."));
    };

    const enforceLimit: preHandlerAsyncHookHandler = async (request, reply) => {
      const limit = await limiter(request);
      if (limit.isAllowed || !limit.isExceeded) return;
      reply.header("Retry-After", limit.ttlInSeconds);
      return reply
        .code(429)
        .send(createProblemDetails(429, "Too Many Requests", "Too many imports. Try again later."));
    };

    // Same shared daily ceiling as the gen routes; unreadable spend fails closed.
    const enforceCeiling: preHandlerAsyncHookHandler = async (request, reply) => {
      const retryAfter = secondsUntilNextWindow();
      const unavailable = (detail: string) => {
        reply.header("Retry-After", retryAfter);
        return reply.code(503).send(createProblemDetails(503, "Service Unavailable", detail));
      };
      try {
        if (isSpendTrackingDegraded()) throw new Error("usage writes are failing");
        const spend = await getGenSpendToday();
        if (spend.costMicroUsd < Math.round(getGenDailyCeilingUsd() * 1_000_000)) return;
      } catch (err) {
        request.log.error({ err }, "floor-plan import: spend counter unreadable, refusing");
        return unavailable("Image import is temporarily unavailable.");
      }
      request.log.warn("floor-plan import: daily spend ceiling reached, refusing");
      return unavailable("Image import has reached its daily limit. Try again tomorrow.");
    };

    fastify.post(
      IMPORT_PATH,
      {
        bodyLimit: IMPORT_MAX_BYTES,
        // Auth and the flag run before the body is parsed, so a refused caller never
        // makes the server buffer up to 10 MB or hear a 415 first.
        onRequest: [requireAuth, enforceEnabled],
        preHandler: [enforceLimit, enforceCeiling],
      },
      async (request, reply) => {
        const query = QuerySchema.safeParse(request.query);
        if (!query.success) {
          return reply
            .code(400)
            .send(
              createProblemDetails(400, "Bad Request", "venueId and floorPlanId are required.")
            );
        }
        const result = await importFloorPlanImage({
          log: request.log,
          api: deps.api(request),
          vision: deps.vision(),
          ...(request.user?.id ? { userId: request.user.id } : {}),
          scope: query.data,
          bytes: request.body as Buffer,
          mediaType: request.headers["content-type"]?.split(";")[0]?.trim() ?? "",
        });
        if (result.ok) return { data: { proposal: result.proposal } };
        return reply
          .code(STATUS[result.code])
          .send(createProblemDetails(STATUS[result.code], "Image Import Refused", result.message));
      }
    );
  };
}

export const floorPlanImportRoutes = createFloorPlanImportRoutes();
