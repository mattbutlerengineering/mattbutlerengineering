/**
 * Settings → Team (venue-availability, #7510), declared once (#9657): the team
 * read and its two writes.
 *
 * No error status is declared: the routes declared none, so their problem
 * bodies are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import {
  UpdateTeamMemberRoleRequestSchema,
  UpdateVenueTeamRequestSchema,
  UpdatedTeamMemberSchema,
  VenueTeamSchema,
} from "../schemas/venue-team.js";

export const venueTeamEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: "/api/v1/venues/:id/team",
    params: z.object({ id: z.string() }),
    responses: { 200: { body: z.object({ data: VenueTeamSchema }) } },
  }),
  /** Needs Manager. Answers the stored grant. */
  setHostEmergencyClose: defineEndpoint({
    method: "PATCH",
    path: "/api/v1/venues/:id/team",
    params: z.object({ id: z.string() }),
    body: UpdateVenueTeamRequestSchema,
    responses: { 200: { body: z.object({ data: UpdateVenueTeamRequestSchema }) } },
  }),
  /** Needs Manager. 403 when a non-owner changes an owner; 409 when no Manager would remain. */
  setRole: defineEndpoint({
    method: "PATCH",
    path: "/api/v1/venues/:id/team/members/:userSub",
    params: z.object({ id: z.string(), userSub: z.string() }),
    body: UpdateTeamMemberRoleRequestSchema,
    responses: { 200: { body: z.object({ data: UpdatedTeamMemberSchema }) } },
  }),
};
