import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, venueTeamEndpoints } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { isPatRequest } from "../middleware/pat-auth.js";
import { LastManagerError, OwnerProtectedError } from "../services/venue-team.js";
import { venueScoped } from "./venue-scope.js";
import { staffFailureProblem } from "./booking-refusal.js";

/** The team routes address the venue by its own `:id`, like the venue self-routes. */
const venueFromRouteId = { venue: { from: "params", field: "id" } } as const;
const venueManagerFromRouteId = { ...venueFromRouteId, access: "manager" } as const;

const VENUE_NOT_FOUND = "Venue not found";
const MEMBER_NOT_FOUND = "This person is not a member of this venue";

/**
 * Settings → Team (venue-availability, #7510): each member's Manager / Host
 * role and the "Hosts can close in an emergency" grant. Any member reads;
 * writes need Manager (owner or manager membership, admins bypass).
 */
export const venueTeamRoutes: FastifyPluginAsync = async (fastify) => {
  const { venueTeamService } = fastify.services;

  registerEndpoint(fastify, venueTeamEndpoints.get, {
    docs: { summary: "List a venue's team with each member's role", tags: ["Venues"] },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId, isAdmin }) => {
      // Read the sign-in display name strictly from the verified JWT identity
      // (never from request input, and never for a PAT).
      const viewerDisplayName = isPatRequest(request) ? null : (request.user?.name ?? null);
      const team = await venueTeamService.get(
        venueId,
        request.user?.raw.sub ?? "",
        isAdmin,
        viewerDisplayName
      );
      if (!team) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: team };
    }),
  });

  registerEndpoint(fastify, venueTeamEndpoints.setHostEmergencyClose, {
    docs: { summary: "Set whether Hosts can close the venue in an emergency", tags: ["Venues"] },
    preValidation: requireAuth,
    handler: venueScoped(venueManagerFromRouteId, async (request, reply, { venueId }) => {
      const { hostEmergencyClose } = request.body;
      if (!(await venueTeamService.setHostEmergencyClose(venueId, hostEmergencyClose))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: { hostEmergencyClose } };
    }),
  });

  registerEndpoint(fastify, venueTeamEndpoints.setRole, {
    docs: {
      summary: "Make a member a Manager or a Host",
      description:
        "Refuses with 403 when a non-owner changes an owner's role, and with 409 when the change would leave the venue without an owner or manager.",
      tags: ["Venues"],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueManagerFromRouteId, async (request, reply, { venueId, isAdmin }) => {
      // The caller's own role decides whether they may touch an owner's row;
      // an admin passes without a lookup, as in `requireVenueRole`.
      const callerRole = isAdmin
        ? null
        : await request.server.venueRoleLookup(request.user?.raw.sub ?? "", venueId);
      try {
        const member = await venueTeamService.setRole(
          venueId,
          request.params.userSub,
          request.body.role,
          { isAdmin, role: callerRole }
        );
        if (!member) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", MEMBER_NOT_FOUND));
        }
        return { data: member };
      } catch (error) {
        if (error instanceof OwnerProtectedError) {
          return reply.code(403).send(createProblemDetails(403, "Forbidden", error.message));
        }
        if (error instanceof LastManagerError) {
          return reply.code(409).send(
            staffFailureProblem({
              status: 409,
              title: "Conflict",
              detail: error.message,
              code: "team-last-manager",
            })
          );
        }
        throw error;
      }
    }),
  });
};
