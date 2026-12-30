import type { FastifyBaseLogger, FastifyPluginAsync, FastifyRequest } from "fastify";
import type { Reservation } from "@mbe/types";
import { createProblemDetails, reservationsEndpoints } from "@mbe/types";
import { requireAuth, requireVenueAccess, type VenueIdResolver } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";

import { parsePaginationQuery, buildPaginatedResponse } from "@mbe/database";
import { ReservationTransitionError } from "../services/reservation.js";
import { staffActor, type ReservationEventActor } from "../services/reservation-events.js";
import type { DomainServices } from "../services/domain-services.js";
import {
  isPartySizeDepositBlocked,
  moveOutlivesDeposit,
} from "../services/reservation-modification.js";
import { sendBookingRefusal } from "./booking-refusal.js";
import { resolveGuestLink, linkOrCreateGuest } from "../services/guest-link.js";
import { generateManageToken } from "../services/manage-token.js";
import { bodyVenueId, inNamedVenueContext } from "./named-venue.js";
import { venueScoped } from "./venue-scope.js";
import { resolveVenueId } from "../services/resolve-venue.js";

/** The authenticated user as the reservation event log's staff actor. */
const requestActor = (request: FastifyRequest): ReservationEventActor =>
  staffActor(request.user?.id, request.actedVia);

/**
 * The venue a staff reservations-list request is scoped to (#4865, #8256).
 * The route accepts `venueId`, `guestId`, or both. A named `venueId` wins:
 * the access check runs against it and the list is filtered to that venue
 * AND the guest. With only `guestId` (older clients), the venue is the
 * guest's own, resolved through the SECURITY DEFINER `app_resolve_venue_id`
 * — never `guestService.getById`, an unscoped read of the FORCE-RLS `guests`
 * table that resolves `null` with no venue context (ADR-026 §4) and 403'd
 * every guest card in production (Sentry HOSPITALITY-E, #8256). `null`
 * (nothing named, or an unknown guest) is deny for a non-admin; the guest's
 * venue is never substituted into a whole-venue list without the guest filter.
 */
const listVenueCache = new WeakMap<FastifyRequest, Promise<string | null>>();

const resolveListVenueId = (request: FastifyRequest): Promise<string | null> => {
  const cached = listVenueCache.get(request);
  if (cached) return cached;

  const query = (request.query ?? {}) as { venueId?: unknown; guestId?: unknown };
  const result =
    typeof query.venueId === "string"
      ? Promise.resolve(query.venueId)
      : typeof query.guestId === "string"
        ? resolveVenueId("guest", query.guestId)
        : Promise.resolve(null);

  listVenueCache.set(request, result);
  return result;
};

const reservationsListVenueId: VenueIdResolver = (request) => resolveListVenueId(request);

/**
 * The `/:id` routes' venue scope (ADR-020 ownership, ADR-026 context): the
 * reservation's venue resolves through the SECURITY DEFINER resolver, the row
 * loads inside that venue's context (so it is visible under FORCE), and the
 * caller must be an admin or the reservation's guest (verified JWT email ===
 * `guestEmail`). An unknown id is a 404 for admins and the ownership guard's
 * 403 (or 401 with no verified email) for everyone else, never leaking
 * existence. The handler then runs in the same context, so every transition
 * and effect it starts is venue-scoped.
 */
const reservationOwnerScope = (reservationService: DomainServices["reservationService"]) =>
  ({
    venue: {
      entity: "reservation",
      key: (request: { params: { id: string } }) => request.params.id,
      load: (id: string) => reservationService.getById(id),
      notFound: "Reservation not found",
    },
    access: {
      owner: (reservation: Reservation) => reservation.guestEmail ?? null,
      orMember: true,
    },
  }) as const;

export const reservationRoutes: FastifyPluginAsync = async (fastify) => {
  const { reservationService } = fastify.services;
  const ownerScope = reservationOwnerScope(reservationService);

  /**
   * Shared cancel adapter for the PATCH (status: CANCELLED) and DELETE
   * routes below. Both routes are scoped by `reservationOwnerScope`, which
   * admits the reservation OWNER (guest email match), not only an
   * admin or a venue member — so `isAdmin` here MUST come from the verified
   * `scope.isStaff` flag `venueScoped` derives from the JWT's permissions and
   * the server-side membership lookup, never from a client-supplied value,
   * otherwise an owner could get the fee-waived staff refund on their own
   * cancellation. Admins and venue members get staff semantics
   * (waived fee, deposit refunded in full); a non-admin owner gets guest
   * semantics (the venue's cancellation-fee policy applies) — see
   * `cancelReservationWithDeposit`. A manage token is generated (not
   * faked) so the guest cancellation email still carries a working manage
   * link when the reservation has a guest email on file.
   */
  async function cancelReservationForRequest(
    reservation: Reservation,
    logger: FastifyBaseLogger,
    isAdmin: boolean,
    door: "staff-patch" | "staff-delete",
    options: {
      cancellationReason?: string;
      cancellationNote?: string;
      actor?: ReservationEventActor;
    } = {}
  ) {
    const manageToken = reservation.guestEmail
      ? generateManageToken(reservation.id, reservation.guestEmail)
      : "";
    return fastify.transitions.cancel(reservation, {
      door,
      initiator: isAdmin ? "staff" : "guest",
      manageToken,
      reason: options.cancellationReason,
      note: options.cancellationNote,
      actor: options.actor,
      log: logger,
    });
  }

  // List reservations
  registerEndpoint(fastify, reservationsEndpoints.list, {
    docs: {
      summary: "List reservations",
      operationId: "listReservations",
      description:
        "Retrieve a paginated list of reservations. Can filter by date, status, table, venue, or guest name.",
      tags: ["Reservations"],
    },
    preValidation: requireAuth,
    preHandler: requireVenueAccess(fastify.venueMembershipLookup, reservationsListVenueId),
    handler: async (request, _reply) => {
      const { page, limit } = parsePaginationQuery(request.query);
      const { guestId, guestName } = request.query;
      // A guest-filtered list always runs in a venue's context (the named one,
      // else the guest's). Only an admin's unfiltered list may name none.
      const venueId =
        (guestId ? await resolveListVenueId(request) : request.query.venueId) ?? undefined;
      if (guestId && !venueId) {
        // Only an admin reaches here (the guard denied everyone else): an
        // unknown guest has no reservations.
        return buildPaginatedResponse<Reservation>([], page, limit, 0);
      }
      return inNamedVenueContext(venueId, () =>
        reservationService.list({
          page,
          limit,
          date: request.query.date,
          status: request.query.status,
          tableId: request.query.tableId,
          venueId,
          guestId,
          guestName,
        })
      );
    },
  });

  // Get current user's reservations (must come before /:id)
  registerEndpoint(fastify, reservationsEndpoints.getMine, {
    docs: {
      summary: "Get current user's reservations",
      operationId: "getMyReservations",
      description: "Retrieve reservations for the currently authenticated user.",
      tags: ["Reservations"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const authUser = request.user;
      if (!authUser) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }

      const { page, limit } = parsePaginationQuery(request.query);
      return reservationService.listByUserId(authUser.id, page, limit);
    },
  });

  // Create walk-in reservation (must be before /:id)
  registerEndpoint(fastify, reservationsEndpoints.walkIn, {
    docs: {
      summary: "Create a walk-in reservation",
      operationId: "createWalkIn",
      description:
        "Create an immediate walk-in reservation. Sets the reservation to CONFIRMED status and marks the table as OCCUPIED. Requires authentication.",
      tags: ["Reservations"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply) => {
      const userId = request.user?.id;
      // A picked guest must belong to this venue; unknown and foreign ids get
      // the same answer, before anything is written.
      if (request.body.guestId) {
        const link = await resolveGuestLink({
          venueId: request.body.venueId,
          guestId: request.body.guestId,
        });
        if (!link.ok) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Unknown guest for this venue"));
        }
      }
      // createWalkIn inserts the reservation AND flips the table to OCCUPIED in
      // a single transaction. If the table update fails the whole thing rolls
      // back and rejects, so its live events are set off only after a
      // committed, consistent state.
      const result = await fastify.transitions.createWalkIn(
        request.body,
        userId,
        requestActor(request)
      );
      if (!result.success) return sendBookingRefusal(reply, result.refusal);
      if (request.body.waitlistEntryId) {
        const { venueId } = request.body;
        // The entry was seated inside the walk-in's transaction; the queue behind it moves up.
        // Best effort: the seating is committed, and a numbering hiccup must not fail it.
        try {
          await fastify.services.waitlistService.recalculate(venueId, (changes) => {
            for (const change of changes) {
              fastify.waitlistNotifier.notifyPositionUpdate(change).catch(() => {
                // Already logged inside the notifier
              });
            }
          });
        } catch (err) {
          request.log.error({ err }, "waitlist recalculation after walk-in seating failed");
        }
        fastify.reservationEvents.emitWaitlistChanged(venueId);
      }
      return reply.code(201).send({ data: result.reservation });
    }),
  });

  // Get reservation by ID
  registerEndpoint(fastify, reservationsEndpoints.get, {
    docs: {
      summary: "Get reservation by ID",
      operationId: "getReservationById",
      description: "Retrieve a single reservation by its unique identifier.",
      tags: ["Reservations"],
    },
    preValidation: requireAuth,
    handler: venueScoped(ownerScope, async (_request, _reply, { entity: reservation }) => ({
      data: reservation,
    })),
  });

  // Create reservation
  registerEndpoint(fastify, reservationsEndpoints.create, {
    docs: {
      summary: "Create a new reservation",
      operationId: "createReservation",
      description:
        "Create a new reservation (staff). Requires authentication and membership of the body's venueId (platform admins are exempt). Guests book through the public booking routes instead.",
      tags: ["Reservations"],
    },
    // Staff-only: guests book through `/public/v1/venues/:slug/*`. The
    // route-level limiter keeps the default `onRequest` hook, so it runs
    // before requireAuth and the 401 surface stays bounded
    // (gotchas § Fastify / rate limiting).
    preValidation: requireAuth,
    preHandler: requireVenueAccess(fastify.venueMembershipLookup, bodyVenueId),
    config: {
      rateLimit: {
        max: 20,
        timeWindow: "1 minute",
      },
    },
    handler: async (request, reply) =>
      inNamedVenueContext(request.body.venueId, async () => {
        const userId = request.user?.id;

        const useEnhancedValidation = request.features.check("enhanced-validation");

        if (useEnhancedValidation && request.body.partySize > 20) {
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                "Party size exceeds limit for enhanced validation"
              )
            );
        }

        // requireVenueAccess has already admitted only a member of the body's
        // venueId (or a platform admin), so CRM linking runs whenever a venue
        // is named.
        let body = request.body;
        if (request.body.venueId) {
          const link = await linkOrCreateGuest({
            venueId: request.body.venueId,
            guestId: request.body.guestId,
            guestEmail: request.body.guestEmail,
            guestPhone: request.body.guestPhone,
            guestName: request.body.guestName,
          });
          if (!link.ok) {
            return reply
              .code(400)
              .send(createProblemDetails(400, "Bad Request", "Unknown guest for this venue"));
          }
          if (link.guestId) {
            body = { ...request.body, guestId: link.guestId };
          }
        }

        const result = await fastify.transitions.createByStaff(body, userId, requestActor(request));

        if (!result.success) return sendBookingRefusal(reply, result.refusal);

        return reply.code(201).send({ data: result.reservation });
      }),
  });

  // Update reservation
  registerEndpoint(fastify, reservationsEndpoints.update, {
    docs: {
      summary: "Update a reservation",
      operationId: "updateReservation",
      description:
        "Update an existing reservation. Only provided fields will be updated. Venue staff and admins may change any field; the reservation's guest may only cancel it (status CANCELLED), and any other change by a guest answers 403.",
      tags: ["Reservations"],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      ownerScope,
      async (request, reply, { entity: reservation, isStaff: isAdmin, venueId }) => {
        if (request.body.status === "CANCELLED") {
          try {
            const result = await cancelReservationForRequest(
              reservation,
              request.log,
              isAdmin,
              "staff-patch",
              {
                cancellationReason: request.body.cancellationReason,
                cancellationNote: request.body.cancellationNote,
                actor: isAdmin ? requestActor(request) : undefined,
              }
            );

            if (!result.success) {
              return reply
                .code(result.status)
                .send(createProblemDetails(result.status, result.title, result.detail));
            }

            return { data: result.reservation };
          } catch (err) {
            if (err instanceof ReservationTransitionError) {
              return reply.code(409).send(createProblemDetails(409, "Conflict", err.message));
            }
            throw err;
          }
        }

        // The scope also admits the reservation's owner (guest email match).
        // An owner may cancel (above); every other change belongs to staff, as
        // guest-side edits go through the manage-token routes' own rules.
        // The scope treats a caller whose email matches the booking as its owner
        // before it reads membership, so a venue member who also holds the
        // booking is checked here.
        const isVenueMember =
          isAdmin || (await request.server.venueMembershipLookup(request.user!.id, venueId));
        if (!isVenueMember) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                "Only venue staff can change a reservation; guests can cancel their own."
              )
            );
        }

        if (request.body.status === "NO_SHOW") {
          try {
            const result = await fastify.transitions.noShow(
              reservation,
              request.log,
              isVenueMember ? requestActor(request) : undefined
            );

            if (!result.success) {
              return reply
                .code(result.status)
                .send(createProblemDetails(result.status, result.title, result.detail));
            }

            return {
              data: result.reservation,
              ...(result.depositWarning && { warning: result.depositWarning }),
            };
          } catch (err) {
            if (err instanceof ReservationTransitionError) {
              return reply.code(409).send(createProblemDetails(409, "Conflict", err.message));
            }
            throw err;
          }
        }

        // #2998: staff PATCH accepts partySize but previously bypassed the
        // per_person-deposit guard added for the public manage route in
        // #2997/#2931 (decision: Block) — route through the same check here
        // so a staff caller can't silently diverge a held/pending deposit
        // either. Staff who need to override should capture/refund the
        // deposit first, or cancel and rebook.
        if (
          request.body.partySize !== undefined &&
          (await isPartySizeDepositBlocked(
            reservation,
            request.body.partySize,
            fastify.services.depositService
          ))
        ) {
          return reply
            .code(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                "This venue charges a per-person deposit and a payment is already pending or " +
                  "held for this reservation. Capture or refund the deposit before changing party " +
                  "size, or cancel this reservation and rebook to get a correctly re-priced hold.",
                "about:blank",
                undefined,
                { code: "PARTY_SIZE_DEPOSIT_HELD" }
              )
            );
        }

        try {
          const result = await fastify.transitions.updateByStaff(
            reservation,
            request.body,
            isVenueMember ? requestActor(request) : undefined
          );

          if (!result.success) return sendBookingRefusal(reply, result.refusal);

          const depositLapses = await moveOutlivesDeposit(
            reservation,
            new Date(result.reservation.startTime),
            fastify.services.depositService
          ).catch((err: unknown) => {
            // The move is saved; answering with an error would say it was not.
            request.log.error(
              { err, reservationId: reservation.id },
              "Deposit expiry check failed"
            );
            return false;
          });

          return {
            data: result.reservation,
            ...(depositLapses && {
              warning: "The guest's deposit is a card hold that will run out before the new date.",
              warningCode: "DEPOSIT_WOULD_EXPIRE" as const,
            }),
          };
        } catch (err) {
          if (err instanceof ReservationTransitionError) {
            return reply.code(409).send(createProblemDetails(409, "Conflict", err.message));
          }
          throw err;
        }
      }
    ),
  });

  // Cancel reservation (DELETE)
  registerEndpoint(fastify, reservationsEndpoints.cancel, {
    docs: {
      summary: "Cancel a reservation",
      operationId: "cancelReservation",
      description: "Cancel a reservation. The reservation is marked as cancelled but not deleted.",
      tags: ["Reservations"],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      ownerScope,
      async (request, reply, { entity: reservation, isStaff: isAdmin }) => {
        try {
          const result = await cancelReservationForRequest(
            reservation,
            request.log,
            isAdmin,
            "staff-delete",
            { actor: isAdmin ? requestActor(request) : undefined }
          );
          if (!result.success) {
            return reply
              .code(result.status)
              .send(createProblemDetails(result.status, result.title, result.detail));
          }
          return { data: result.reservation };
        } catch (err) {
          if (err instanceof ReservationTransitionError) {
            return reply.code(409).send(createProblemDetails(409, "Conflict", err.message));
          }
          throw err;
        }
      }
    ),
  });
};
