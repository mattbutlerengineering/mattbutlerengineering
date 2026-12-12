import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails } from "@mbe/types";
import { EVENT_REQUEST_STATUSES } from "@mbe/types/schemas";
import type { EventRequestStatus } from "@mbe/types/schemas";
import type { ListEventRequestsOptions } from "../services/event-request.js";
import { requireAuth } from "@mbe/auth/fastify";
import { venueScoped } from "./venue-scope.js";

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function integerParam(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === undefined) return fallback;
  const value = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** Null when any parameter is malformed. */
function parseListQuery(query: Record<string, unknown>): ListEventRequestsOptions | null {
  const page = integerParam(query.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const pageSize = integerParam(query.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const status = query.status;
  if (page === null || pageSize === null) return null;
  if (status === undefined) return { page, pageSize };
  const known = (EVENT_REQUEST_STATUSES as readonly unknown[]).includes(status);
  return known ? { status: status as EventRequestStatus, page, pageSize } : null;
}

/** The inbox is the owner's: Manager access (owner or manager membership; Hosts get 403). */
const ownerScope = { venue: "query", access: "manager" } as const;

/**
 * The Big Table (#11562) owner inbox. Every read names the venue and the service
 * filters on it, so another venue's request id is a 404, never a 403.
 */
export const eventRequestRoutes: FastifyPluginAsync = async (fastify) => {
  const { eventRequestService } = fastify.services;

  fastify.get<{ Querystring: { venueId: string } }>(
    "/",
    {
      preHandler: requireAuth,
      schema: {
        summary: "List the venue's event requests, newest first",
        tags: ["Event requests"],
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const options = parseListQuery(request.query);
      if (!options) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid event request query"));
      }
      return eventRequestService.list(venueId, options);
    })
  );

  fastify.get<{ Querystring: { venueId: string } }>(
    "/new-count",
    {
      preHandler: requireAuth,
      schema: { summary: "Count the venue's NEW event requests", tags: ["Event requests"] },
    },
    venueScoped(ownerScope, async (_request, _reply, { venueId }) => ({
      data: { count: await eventRequestService.countNew(venueId) },
    }))
  );

  fastify.get<{ Params: { id: string }; Querystring: { venueId: string } }>(
    "/:id",
    {
      preHandler: requireAuth,
      schema: { summary: "Get one event request", tags: ["Event requests"] },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const found = await eventRequestService.getById(venueId, request.params.id);
      if (!found) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Event request not found"));
      }
      return { data: found };
    })
  );
};
