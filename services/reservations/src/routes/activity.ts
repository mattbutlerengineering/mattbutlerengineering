import type { FastifyPluginAsync } from "fastify";
import { ActivityQuerySchema, activityEndpoints, createProblemDetails } from "@mbe/types";
import { hasPermission, requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { InvalidActivityCursorError, InvalidActivityFilterError } from "../services/activity.js";

/**
 * Venue group activity timeline route (#13898).
 *
 * Mounted at `ACTIVITY_PATH` (already proxied by Cloudflare Worker and DO ingress).
 * Strictly enforces per-venue membership for non-admins and executes every event
 * table read inside `runWithVenueContext(venueId, ...)`.
 */
export const activityRoutes: FastifyPluginAsync = async (fastify) => {
  const { activityService } = fastify.services;

  registerEndpoint(fastify, activityEndpoints.list, {
    docs: {
      summary: "List venue group activity timeline",
      operationId: "listVenueActivity",
      description:
        "Unified, newest-first operational timeline across ReservationEvent, TableEvent, " +
        "and AvailabilityChange for a venue or venue group. Keyset-paginated with cursor. " +
        "Zero guest PII.",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      const parsedQuery = ActivityQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        const issue = parsedQuery.error.issues[0];
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Invalid query at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`
            )
          );
      }
      const { venueGroupId, venueId, categories, actorType, from, to, q, shown, cursor, limit } =
        parsedQuery.data;
      if (!venueGroupId && !venueId) {
        return reply
          .code(400)
          .send(
            createProblemDetails(400, "Bad Request", "Either venueGroupId or venueId is required")
          );
      }

      try {
        const outcome = await activityService.list({
          venueGroupId,
          venueId,
          categories,
          actorType,
          from,
          to,
          q,
          shown,
          cursor,
          limit,
          userSub: user.raw.sub,
          isAdmin: hasPermission(user, "admin"),
        });
        if (outcome.kind === "forbidden") {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                "You do not have access to the requested venue or venue group"
              )
            );
        }
        if (outcome.kind === "not_found") {
          return reply
            .code(404)
            .send(createProblemDetails(404, "Not Found", "No authorized venues found"));
        }
        return outcome.data;
      } catch (err) {
        if (
          err instanceof InvalidActivityCursorError ||
          err instanceof InvalidActivityFilterError
        ) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", err.message));
        }
        throw err;
      }
    },
  });
};
