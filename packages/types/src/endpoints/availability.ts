/**
 * Staff-facing availability listings, declared once (#9657): the slots for a
 * date and the dates with availability in a range.
 *
 * Every status the routes answer is declared, so a handler that sends an
 * undeclared status or a body off the declared schema fails `tsc` (#10644).
 * 403 is `venueScoped`'s answer to a caller who is not a member of the venue.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  AvailabilityDatesQuerySchema,
  AvailabilityQuerySchema,
} from "../schemas/reservation-requests.js";
import {
  AvailabilityClosureSchema,
  AvailableTableSchema,
  BookingPausedSchema,
  DateAvailabilitySchema,
  TimeSlotSchema,
} from "../schemas/availability-response.js";

export const AVAILABILITY_PREFIX = "/api/v1/availability";

const venueParams = z.object({ venueId: z.string().describe("The venue ID") });

/**
 * The slot as these routes put it on the wire: no `service` or `experience` member. The
 * routes' response schema never carried it, so serialization has always
 * dropped it here (the public widget route is where it is exposed).
 */
const SlotWireSchema = TimeSlotSchema.omit({ service: true, experience: true }).extend({
  tables: z.array(AvailableTableSchema).optional(),
  /**
   * The smallest and largest party the slot takes (#11537), on an available slot; staff only,
   * so it is declared here and not on the guest-facing `TimeSlotSchema`. Optional: older
   * servers omit it.
   */
  partySizes: z.object({ min: z.number().int(), max: z.number().int() }).optional(),
});

const venueForbidden = problem("Forbidden: no access to the venue");

export const availabilityEndpoints = {
  slots: defineEndpoint({
    method: "GET",
    path: `${AVAILABILITY_PREFIX}/:venueId`,
    params: venueParams,
    query: AvailabilityQuerySchema,
    responses: {
      200: {
        body: z.object({
          data: z.array(SlotWireSchema),
          // The same notices the public slots route carries, so a caller can
          // tell a closed or paused day from a fully booked one.
          closure: AvailabilityClosureSchema.optional(),
          bookingPaused: BookingPausedSchema.optional(),
        }),
      },
      400: problem(),
      403: venueForbidden,
      404: problem("Venue not found"),
    },
  }),
  dates: defineEndpoint({
    method: "GET",
    path: `${AVAILABILITY_PREFIX}/:venueId/dates`,
    params: venueParams,
    query: AvailabilityDatesQuerySchema,
    responses: {
      200: { body: z.object({ data: z.array(DateAvailabilitySchema) }) },
      400: problem(),
      403: venueForbidden,
      404: problem("Venue not found"),
    },
  }),
};
