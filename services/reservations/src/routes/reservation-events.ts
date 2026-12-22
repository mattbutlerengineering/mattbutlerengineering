import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, reservationEventEndpoints } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { venueScoped } from "./venue-scope.js";
import {
  DEFAULT_EVENT_PAGE_SIZE,
  InvalidEventCursorError,
  listForReservation,
} from "../services/reservation-events.js";

export const reservationEventRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, reservationEventEndpoints.list, {
    docs: {
      summary: "List a reservation's event history",
      operationId: "listReservationEvents",
      description:
        "Staff-only, oldest-first history of what happened to a reservation. Event " +
        "states are non-PII scheduling snapshots. Paginate by passing the returned " +
        "`nextCursor` back as `cursor`.",
      tags: ["Reservations"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    // Venue members only (not the guest owner: the log carries staff actor ids).
    // An unknown id and another venue's id are indistinguishable to a non-admin.
    handler: venueScoped(
      {
        venue: {
          entity: "reservation",
          key: (request) => request.params.id,
          notFound: "Reservation not found",
        },
      },
      async (request, reply) => {
        try {
          return await listForReservation(request.params.id, {
            limit: request.query.limit ?? DEFAULT_EVENT_PAGE_SIZE,
            cursor: request.query.cursor,
          });
        } catch (err) {
          if (err instanceof InvalidEventCursorError) {
            return reply.code(400).send(createProblemDetails(400, "Bad Request", err.message));
          }
          throw err;
        }
      }
    ),
  });
};
