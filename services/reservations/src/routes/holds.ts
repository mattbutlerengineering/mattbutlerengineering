import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  createProblemDetails,
  holdEndpoints,
  titleForStatus,
  HOLD_SESSION_HEADER,
} from "@mbe/types";
import { randomUUID } from "crypto";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { TABLE_NOT_IN_VENUE_DETAIL } from "../services/table-venue.js";
import { gateProblem } from "../services/assert-bookable.js";
import type { DomainServices } from "../services/domain-services.js";
import { venueScoped, type VenueSource } from "./venue-scope.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { generateManageToken } from "./public-reservations.js";
import { staffActor } from "../services/reservation-events.js";
import { resolveGuestLink } from "../services/guest-link.js";

type HoldIdRoute = { Params: { id: string } };

/**
 * Gets or creates a session ID from the request.
 */
function getSessionId(request: FastifyRequest): string {
  const header = request.headers[HOLD_SESSION_HEADER];
  if (typeof header === "string" && header.length > 0) {
    return header;
  }
  // Generate a new session ID if not provided
  return randomUUID();
}

/**
 * The venue owning the hold addressed by `:id`. `reservation_hold` has no RLS
 * policy, so `holdService.getVenueId` is a plain read (architecture.md: the
 * `resolve` escape hatch). An unknown hold resolves to `null`, which
 * `venueScoped` turns into a 403 for non-admins (so hold existence never
 * leaks) and a 404 `notFound` for platform admins.
 */
const holdVenue = <RG extends HoldIdRoute>(
  holdService: DomainServices["holdService"],
  notFound: string
): VenueSource<RG, undefined> => ({
  // RG is only known to carry `Params: { id }`; the cast restates that for the compiler.
  resolve: async (request) => holdService.getVenueId((request.params as HoldIdRoute["Params"]).id),
  label: "hold.venueId",
  notFound,
});

/**
 * Authenticated (staff) hold routes, mounted under the api/v1 holds prefix.
 * Each registers from its `holdEndpoints` definition (#9657), which declares the
 * request schemas, the success response and every error status.
 *
 * Every route here requires a JWT (#4487) AND membership of the hold's venue
 * (ADR-020), declared through `venueScoped`: the create route reads the body's
 * `venueId`, the `/:id` routes resolve the hold's own `venueId`, and each
 * handler runs inside that venue's context (ADR-026). Every api/v1 route requires auth
 * (only the Stripe webhook is exempt), but these four were exempt in
 * practice because the anonymous public booking widget called them. The widget
 * now uses the hardened public sibling (`public-holds.ts`,
 * `/public/v1/venues/:slug/holds`), which resolves the venue by slug
 * server-side instead of trusting a client-supplied `venueId` and applies a
 * per-IP active-hold cap. This file stays as the staff surface.
 */
export const holdRoutes: FastifyPluginAsync = async (fastify) => {
  const { holdService } = fastify.services;

  // Opportunistic cleanup hook. A failed sweep is maintenance, not the
  // caller's request: log it and carry on rather than answer 500.
  fastify.addHook("onRequest", async (request) => {
    // 1% chance to cleanup expired holds
    try {
      await holdService.maybeCleanup();
    } catch (err) {
      request.log.warn({ err }, "Opportunistic expired-hold cleanup failed");
    }
  });

  // POST / - Create a hold
  registerEndpoint(fastify, holdEndpoints.create, {
    docs: {
      summary: "Create a reservation hold",
      operationId: "createHold",
      description:
        "Create a temporary hold on a time slot. The hold expires after 10 minutes (configurable per venue). " +
        "Pass a session ID via the x-session-id header to track your holds.",
      tags: ["Holds"],
    },
    preHandler: requireAuth,
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    handler: venueScoped({ venue: "body" }, async (request, reply) => {
      const sessionId = getSessionId(request);
      const result = await holdService.create(request.body, sessionId);

      if (result.tableNotInVenue) {
        return reply
          .code(403)
          .send(createProblemDetails(403, titleForStatus(403), TABLE_NOT_IN_VENUE_DETAIL));
      }

      if (result.partyDoesNotFit) {
        return reply
          .code(422)
          .send(
            createProblemDetails(422, titleForStatus(422), result.error ?? "Party does not fit")
          );
      }

      if (result.rejection) {
        return reply.code(422).send(gateProblem(result.rejection));
      }

      if (!result.success) {
        const statusCode = result.error?.includes("not found") ? 404 : 409;
        const title = statusCode === 404 ? "Not Found" : "Conflict";
        return reply
          .code(statusCode)
          .send(createProblemDetails(statusCode, title, result.error ?? "Failed to create hold"));
      }

      // Set the session ID header in response
      reply.header(HOLD_SESSION_HEADER, sessionId);
      return reply.code(201).send({ data: result.hold! });
    }),
  });

  // GET /:id - Get hold status
  registerEndpoint(fastify, holdEndpoints.get, {
    docs: {
      summary: "Get hold status",
      operationId: "getHold",
      description: "Get the status of a reservation hold. Returns 404 if the hold has expired.",
      tags: ["Holds"],
    },
    // Issue #4487: the per-IP cap runs BEFORE requireAuth so anonymous
    // 401-probing is bounded too, as a preHandler ON TOP of the service-wide
    // 100/min onRequest limiter. Deliberately NOT a route-level
    // config.rateLimit — that would replace the global limiter and (#4492)
    // leave stages before the preHandler with no bound at all.
    preHandler: [publicRateLimitHook, requireAuth],
    handler: venueScoped(
      { venue: holdVenue(holdService, "Hold not found or expired") },
      async (request, reply) => {
        const hold = await holdService.getById(request.params.id);

        if (!hold) {
          return reply
            .code(404)
            .send(createProblemDetails(404, "Not Found", "Hold not found or expired"));
        }

        return { data: hold };
      }
    ),
  });

  // DELETE /:id - Release a hold
  registerEndpoint(fastify, holdEndpoints.release, {
    docs: {
      summary: "Release a hold",
      operationId: "releaseHold",
      description:
        "Release a reservation hold. Requires the same session ID that created the hold.",
      tags: ["Holds"],
    },
    // See the GET /:id comment — per-IP cap, then auth, on top of the global limiter.
    preHandler: [publicRateLimitHook, requireAuth],
    handler: venueScoped(
      { venue: holdVenue(holdService, "Hold not found or not owned by this session") },
      async (request, reply) => {
        const sessionId = request.headers[HOLD_SESSION_HEADER];

        if (typeof sessionId !== "string" || sessionId.length === 0) {
          return reply
            .code(401)
            .send(
              createProblemDetails(401, "Unauthorized", `Missing ${HOLD_SESSION_HEADER} header`)
            );
        }

        const released = await holdService.release(request.params.id, sessionId);

        if (!released) {
          return reply
            .code(404)
            .send(
              createProblemDetails(404, "Not Found", "Hold not found or not owned by this session")
            );
        }

        return { success: true };
      }
    ),
  });

  // POST /:id/confirm - Convert hold to reservation
  registerEndpoint(fastify, holdEndpoints.confirm, {
    docs: {
      summary: "Confirm a hold and create reservation",
      operationId: "confirmHold",
      description:
        "Convert a hold into a confirmed reservation. Requires the same session ID that created the hold. " +
        "At least one of guestName, guestEmail, or guestPhone should be provided.",
      tags: ["Holds"],
    },
    // See the GET /:id comment — per-IP cap, then auth, on top of the global limiter.
    preHandler: [publicRateLimitHook, requireAuth],
    handler: venueScoped(
      { venue: holdVenue(holdService, "Hold not found") },
      async (request, reply, { venueId }) => {
        const sessionId = request.headers[HOLD_SESSION_HEADER];

        if (typeof sessionId !== "string" || sessionId.length === 0) {
          return reply
            .code(401)
            .send(
              createProblemDetails(401, "Unauthorized", `Missing ${HOLD_SESSION_HEADER} header`)
            );
        }

        // A picked guest must belong to the hold's venue; unknown and foreign ids
        // get the same answer, before anything is written.
        if (request.body.guestId) {
          const link = await resolveGuestLink({ venueId, guestId: request.body.guestId });
          if (!link.ok) {
            return reply
              .code(400)
              .send(createProblemDetails(400, "Bad Request", "Unknown guest for this venue"));
          }
        }

        // `venueScoped` resolved the hold's venue and entered its context, so the
        // confirm runs inside it and is pinned to that venue.
        const result = await fastify.transitions.confirmHold(
          {
            holdId: request.params.id,
            sessionId,
            guestDetails: request.body,
            venueId,
            actor: staffActor(request.user?.id),
          },
          { door: "staff-hold" }
        );

        if (!result.success && result.rejection) {
          return reply.code(422).send(gateProblem(result.rejection));
        }

        if (!result.success) {
          const statusMap: Record<string, 403 | 404 | 409 | 410 | 422> = {
            NOT_FOUND: 404,
            EXPIRED: 410,
            SESSION_MISMATCH: 403,
            CONFLICT: 409,
            PACING_EXCEEDED: 422,
          };
          const titleMap: Record<string, string> = {
            NOT_FOUND: "Not Found",
            EXPIRED: "Hold Expired",
            SESSION_MISMATCH: "Forbidden",
            CONFLICT: "Conflict",
            PACING_EXCEEDED: "Pacing Limit Reached",
          };
          const statusCode = statusMap[result.errorCode] ?? 409;
          const title = titleMap[result.errorCode] ?? "Conflict";

          return reply.code(statusCode).send(createProblemDetails(statusCode, title, result.error));
        }

        // Self-service manage/cancel token, threaded through so the guest-facing
        // confirmation screen can link straight to the manage page (#4978) —
        // reuses the same signing logic as the authenticated-email path in
        // public-reservations.ts rather than duplicating it. Only mint one when
        // guestEmail was actually provided: confirm-hold.ts stores a missing
        // email as `null`, and requireManageToken checks the token's signed
        // email against that stored value with strict equality — signing with
        // "" instead of omitting the token would produce a manage link that
        // can never validate for a phone-only booking.
        const manageToken = request.body.guestEmail
          ? generateManageToken(result.reservation.id, request.body.guestEmail)
          : undefined;

        return reply.code(201).send({ data: result.reservation, manageToken });
      }
    ),
  });
};
