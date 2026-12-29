/**
 * Guest-facing slot listing, declared once (#11282). Unauthenticated,
 * addressed by venue slug; the first public booking-widget route moved onto a
 * definition. The 200 body carries `closure` for a closed date and
 * `bookingPaused` while online booking is paused.
 */
import { defineEndpoint, problem } from "./define.js";
import {
  PublicAvailabilityResponseSchema,
  PublicOpenHoursResponseSchema,
  PublicOverflowAvailabilityResponseSchema,
} from "../schemas/availability-response.js";
import {
  PublicAvailabilityDatesQuerySchema,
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
  hours: defineEndpoint({
    method: "GET",
    path: `${PUBLIC_AVAILABILITY_PATH}/hours`,
    params: z.object({ slug: z.string() }),
    query: PublicAvailabilityDatesQuerySchema,
    responses: {
      200: { body: PublicOpenHoursResponseSchema },
      400: problem(),
      404: problem(),
      429: problem(),
    },
  }),
  overflow: defineEndpoint({
    method: "GET",
    path: PUBLIC_OVERFLOW_AVAILABILITY_PATH,
    params: z.object({ slug: z.string() }),
    query: PublicOverflowAvailabilityQuerySchema,
    responses: {
      200: { body: PublicOverflowAvailabilityResponseSchema },
      400: problem(),
      404: problem(),
      429: problem(),
    },
  }),
};
