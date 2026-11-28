/**
 * Settings → Team read (venue-availability, #7510), declared once (#9657).
 * The two team writes stay hand-written for now.
 *
 * No error status is declared: the route declared none, so its problem bodies
 * are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import { VenueTeamSchema } from "../schemas/venue-team.js";

export const venueTeamEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: "/api/v1/venues/:id/team",
    params: z.object({ id: z.string() }),
    responses: { 200: { body: z.object({ data: VenueTeamSchema }) } },
  }),
};
