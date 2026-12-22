import type { FastifyPluginAsync } from "fastify";
import {
  CreateTimeUpgradeAuthorizationBodySchema,
  RevokeTimeUpgradeAuthorizationBodySchema,
  createProblemDetails,
  timeUpgradeEndpoints,
  type EndpointRouteGeneric,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { reservationNotFoundProblem } from "./load-reservation-for-manage.js";
import { manageTokenScoped } from "./manage-token-scope.js";
import {
  createTimeUpgradeAuthorization,
  getTimeUpgradeAuthorizations,
  revokeTimeUpgradeAuthorization,
} from "../services/time-upgrade-authorization.js";

const createEndpoint = timeUpgradeEndpoints.create;
const getEndpoint = timeUpgradeEndpoints.get;
const revokeEndpoint = timeUpgradeEndpoints.revoke;

/**
 * Guest-facing manage-token routes for reservation time-upgrade authorizations (#13118).
 * Authenticated exclusively by the existing manage token via `manageTokenScoped`, which
 * checks ownership, resolves the venue, and runs every query inside that venue's RLS context.
 */
export const manageTimeUpgradeRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, createEndpoint, {
    docs: {
      summary: "Authorize a single reservation time change (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof createEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (request, reply, { venueId, reservation }) => {
        const parsed = CreateTimeUpgradeAuthorizationBodySchema.safeParse(request.body);
        if (!parsed.success) {
          return reply
            .status(400)
            .send(
              createProblemDetails(
                400,
                "Invalid Request",
                parsed.error.issues[0]?.message ?? "Invalid time-upgrade authorization request",
                "about:blank",
                undefined,
                { code: "VALIDATION_ERROR", details: { issues: parsed.error.issues } }
              )
            );
        }

        const { venueId: requestedVenueId, ...body } = parsed.data;
        const result = await createTimeUpgradeAuthorization({
          ...body,
          venueId,
          reservationId: reservation.id,
          ...(requestedVenueId !== undefined ? { requestedVenueId } : {}),
        });

        if (!result.ok) {
          return reply
            .status(result.status)
            .send(
              createProblemDetails(
                result.status,
                result.title,
                result.detail,
                "about:blank",
                undefined,
                { code: result.code }
              )
            );
        }

        return reply.status(201).send({ data: result.authorization });
      }
    ),
  });

  registerEndpoint(fastify, getEndpoint, {
    docs: {
      summary: "Read active time-upgrade authorization and history (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof getEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (_request, reply, { venueId, reservation }) => {
        const view = await getTimeUpgradeAuthorizations({
          venueId,
          reservationId: reservation.id,
        });
        return reply.status(200).send({ data: view });
      }
    ),
  });

  registerEndpoint(fastify, revokeEndpoint, {
    docs: {
      summary: "Revoke an active time-upgrade authorization (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    // Ajv rejects an undefined body against an object schema, so validate and
    // default an omitted DELETE body to {} before Fastify validation runs.
    preValidation: async (request) => {
      const parsed = RevokeTimeUpgradeAuthorizationBodySchema.safeParse(request.body ?? {});
      if (request.body === undefined && parsed.success) {
        request.body = parsed.data;
      }
    },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof revokeEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (request, reply, { venueId, reservation }) => {
        const parsed = RevokeTimeUpgradeAuthorizationBodySchema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return reply
            .status(400)
            .send(
              createProblemDetails(
                400,
                "Invalid Request",
                parsed.error.issues[0]?.message ?? "Invalid revoke request",
                "about:blank",
                undefined,
                { code: "VALIDATION_ERROR", details: { issues: parsed.error.issues } }
              )
            );
        }

        const result = await revokeTimeUpgradeAuthorization({
          venueId,
          reservationId: reservation.id,
          authorizationId: request.params.authorizationId,
          ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
          ...(parsed.data.expectedVersion !== undefined
            ? { expectedVersion: parsed.data.expectedVersion }
            : {}),
        });

        if (!result.ok) {
          return reply
            .status(result.status)
            .send(
              createProblemDetails(
                result.status,
                result.title,
                result.detail,
                "about:blank",
                undefined,
                { code: result.code }
              )
            );
        }

        return reply.status(200).send({ data: result.authorization });
      }
    ),
  });
};
