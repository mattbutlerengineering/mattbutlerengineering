/**
 * Brand Match (#11825): read brand candidates off a venue's website. Read-only:
 * saving a chosen theme is the existing venue settings PATCH.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { ExtractThemeRequestSchema, ExtractThemeResponseSchema } from "../schemas/venue.js";

export const venueThemeEndpoints = {
  /** 422 when the site is unreachable or not allowed to be fetched. */
  extract: defineEndpoint({
    method: "POST",
    path: "/api/v1/venues/:id/theme/extract",
    params: z.object({ id: z.string() }),
    body: ExtractThemeRequestSchema,
    responses: {
      200: { body: ExtractThemeResponseSchema },
      400: problem(),
      403: problem(),
      422: problem(),
      429: problem(),
    },
  }),
};
