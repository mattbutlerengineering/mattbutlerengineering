/**
 * Guest-facing slot listing, declared once (#11282). Unauthenticated,
 * addressed by venue slug; the first public booking-widget route moved onto a
 * definition. The 200 body carries `closure` for a closed date and
 * `bookingPaused` while online booking is paused.
 */
import { defineEndpoint, problem } from "./define.js";
import {
  PublicAvailabilityResponseSchema,
  PublicOverflowAvailabilityResponseSchema,
} from "../schemas/availability-response.js";
import {
  PublicAvailabilityQuerySchema,
  PublicOverflowAvailabilityQuerySchema,
} from "../schemas/reservation-requests.js";
import { z } from "zod";

export const PUBLIC_AVAILABILITY_PATH = "/public/v1/venues/:slug/availability";

export const PUBLIC_OVERFLOW_AVAILABILITY_PATH = "/public/v1/venues/:slug/overflow-availability";

export const publicAvailabilityEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: PUBLIC_AVAILABILITY_PATH,
    params: z.object({ slug: z.string() }),
    query: PublicAvailabilityQuerySchema,
    responses: {
      200: { body: PublicAvailabilityResponseSchema },
      400: problem(),
      404: problem(),
    },
  }),
  /** Open sister-venue slots when this venue's group enables cross-venue overflow (#13701). */
  overflow: defineEndpoint({
    method: "GET",
    path: PUBLIC_OVERFLOW_AVAILABILITY_PATH,
    params: z.object({ slug: z.string() }),
    query: PublicOverflowAvailabilityQuerySchema,
    responses: {
      200: { body: PublicOverflowAvailabilityResponseSchema },
      400: problem(),
      404: problem(),
    },
  }),
};
