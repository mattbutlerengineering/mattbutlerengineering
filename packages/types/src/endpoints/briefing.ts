/**
 * Tonight's service briefing, declared once (#9657): PENDING and CONFIRMED
 * reservations of a venue and date, each with its table and guest card.
 *
 * The statuses are the ones the route declared: 400, 401 and 500 as problem
 * bodies. A 403 for a non-member is sent by `venueScoped` as written.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { BriefingEntrySchema } from "../schemas/briefing.js";
import { BriefingQuerySchema } from "../schemas/reservation-requests.js";

export const BRIEFING_PATH = "/api/v1/briefing";

export const briefingEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: BRIEFING_PATH,
    query: BriefingQuerySchema,
    responses: {
      200: {
        description: "Service briefing with enriched reservation data",
        body: z.object({ data: z.array(BriefingEntrySchema) }),
      },
      400: problem("Missing required query parameters"),
      401: problem("Authentication required"),
      500: problem("Internal server error"),
    },
  }),
};
