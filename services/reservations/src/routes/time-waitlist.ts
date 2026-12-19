import type { FastifyPluginAsync } from "fastify";
import type { ApiResponse, TimeWaitlistEntry } from "@mbe/types";
import {
  createProblemDetails,
  listTimeWaitlistQueryJsonSchema,
  ListTimeWaitlistQuerySchema,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import type { TimeWaitlistEntryRecord } from "../services/time-waitlist.js";
import { venueScoped } from "./venue-scope.js";

function toWire(entry: TimeWaitlistEntryRecord): TimeWaitlistEntry {
  return {
    id: entry.id,
    venueId: entry.venueId,
    serviceDate: entry.serviceDate,
    requestedTime: entry.requestedTime,
    partySize: entry.partySize,
    guestName: entry.guestName,
    guestPhone: entry.guestPhone,
    status: entry.status,
    offerExpiresAt: entry.offerExpiresAt?.toISOString() ?? null,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

/**
 * Staff-facing read route for time-based waitlist entries (ADR-042, #10480).
 * Scoped to the requested venue via `venueScoped({ venue: "query" })`.
 */
export const timeWaitlistRoutes: FastifyPluginAsync = async (fastify) => {
  const { timeWaitlistService } = fastify.services;

  fastify.get<{
    Querystring: { venueId: string; serviceDate?: string };
    Reply: ApiResponse<TimeWaitlistEntry[]> | ReturnType<typeof createProblemDetails>;
  }>(
    "/",
    {
      preHandler: requireAuth,
      schema: {
        summary: "List time-based waitlist entries for a venue",
        operationId: "listTimeWaitlistEntries",
        tags: ["Waitlist"],
        querystring: listTimeWaitlistQueryJsonSchema,
      },
    },
    venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const parsed = ListTimeWaitlistQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid query parameters"));
      }
      const entries = await timeWaitlistService.listForVenue(venueId, {
        serviceDate: parsed.data.serviceDate,
      });
      return { data: entries.map(toWire) };
    })
  );
};
