import type { FastifyPluginAsync } from "fastify";
import type { ReservationChanges } from "../services/reservation-modification.js";
import {
  createProblemDetails,
  manageReservationEndpoints,
  type EndpointRouteGeneric,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import {
  guardManageState,
  manageProblemDetails,
  reservationNotFoundProblem,
} from "./load-reservation-for-manage.js";
import { manageTokenScoped } from "./manage-token-scope.js";
import { serializeManagedReservation } from "../services/serializers.js";
import { guestActor } from "../services/reservation-events.js";
import { gateProblem } from "../services/assert-bookable.js";
import { decrementHoldCount } from "../middleware/public-rate-limit.js";

const modifyEndpoint = manageReservationEndpoints.modify;

const SESSION_ID_HEADER = "x-session-id";

export const modifyReservationRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, modifyEndpoint, {
    docs: {},
    config: {
      rateLimit: { max: 10, timeWindow: "1 minute" },
    },
    // ADR-026 §3.3 item 4: the scope verifies the token, resolves the venue
    // and loads the reservation once; the whole modify flow runs inside that
    // venue's RLS context.
    handler: manageTokenScoped<EndpointRouteGeneric<typeof modifyEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (request, reply, { reservation, token }) => {
        const preamble = guardManageState(reservation);
        if (!preamble.ok) {
          return reply.status(preamble.status).send(manageProblemDetails(preamble, "modify"));
        }

        // Request schemas are permissive (no additionalProperties), so a
        // status in the body would otherwise be silently ignored.
        if (request.body && "status" in request.body) {
          return reply
            .status(400)
            .send(
              createProblemDetails(
                400,
                "Status Change Not Allowed",
                "Guests cannot change a reservation's status through this endpoint",
                "about:blank",
                undefined,
                { code: "STATUS_CHANGE_NOT_ALLOWED" }
              )
            );
        }

        const { holdId, ...body } = request.body ?? {};
        // The body schema lets unknown fields through; occasion and seating are not editable here.
        const {
          occasion: _occasion,
          seatingPreference: _seating,
          ...changes
        } = body as typeof body & Pick<ReservationChanges, "occasion" | "seatingPreference">;
        const sessionId = request.headers[SESSION_ID_HEADER];
        if (holdId && (typeof sessionId !== "string" || sessionId.length === 0)) {
          return reply
            .status(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                `Pass the booking session ID via the ${SESSION_ID_HEADER} header to modify using a hold.`,
                "about:blank",
                undefined,
                { code: "HOLD_REQUIRED" }
              )
            );
        }
        const hold =
          holdId && typeof sessionId === "string" && sessionId.length > 0
            ? { holdId, sessionId }
            : undefined;

        const result = await fastify.transitions.modifyByGuest(
          preamble.reservation,
          changes,
          token,
          hold,
          guestActor(preamble.reservation.guestId)
        );

        if (!result.success && result.rejection) {
          return reply.status(422).send(gateProblem(result.rejection));
        }

        if (!result.success) {
          return reply.status(result.status).send(
            createProblemDetails(
              result.status,
              result.title,
              result.detail,
              "about:blank",
              undefined,
              {
                code: result.code,
              }
            )
          );
        }

        // The change used up its hold, so it no longer counts against the per-IP cap.
        if (hold) decrementHoldCount(request.ip);

        return reply.status(200).send({
          data: {
            reservation: serializeManagedReservation(result.reservation),
          },
        });
      }
    ),
  });
};
