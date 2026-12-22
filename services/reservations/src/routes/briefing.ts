import type { FastifyPluginAsync } from "fastify";
import { briefingEndpoints, createProblemDetails } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { venueScoped } from "./venue-scope.js";

export const briefingRoutes: FastifyPluginAsync = async (fastify) => {
  const { briefingService } = fastify.services;

  registerEndpoint(fastify, briefingEndpoints.list, {
    docs: {
      summary: "Get tonight's service briefing",
      operationId: "getServiceBriefing",
      description:
        "Returns PENDING and CONFIRMED reservations for the given date and venue, enriched with full guest CRM data.",
      tags: ["Briefing"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    // Venue authorization (ADR-020) and RLS context (ADR-026) come from
    // venueScoped: by the time the handler runs the caller is a platform admin
    // or a member of `venueId`. The schema requires both params, so the admin
    // 400 below is reached only by an empty `venueId`.
    handler: venueScoped(
      {
        venue: {
          from: "query",
          field: "venueId",
          missing: "venueId query parameter is required",
        },
      },
      async (request, reply, { venueId }) => {
        const { date } = request.query;

        if (!date) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "date query parameter is required"));
        }

        const data = await briefingService.getBriefing({ date, venueId });
        return { data };
      }
    ),
  });
};
