/**
 * Booking step counts (ADR-103): how many times each step of the public booking page was
 * reached at a venue on a day. The request names a step and nothing about the guest.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";

/** The steps every booking can go through, in order. `payment` only shows when a deposit is due. */
export const BOOKING_STEPS = [
  "date-party",
  "time-slot",
  "guest-details",
  "payment",
  "confirmation",
] as const;

export const BookingStepNameSchema = z.enum(BOOKING_STEPS);
export type BookingStepName = z.infer<typeof BookingStepNameSchema>;

export const BookingStepCountsSchema = z.record(
  BookingStepNameSchema,
  z.number().int().nonnegative()
);
export type BookingStepCounts = z.infer<typeof BookingStepCountsSchema>;

export const BookingStepBodySchema = z.object({ step: BookingStepNameSchema }).strict();

export const bookingStepEndpoints = {
  count: defineEndpoint({
    method: "POST",
    path: "/public/v1/venues/:slug/booking-steps",
    params: z.object({ slug: z.string() }),
    body: BookingStepBodySchema,
    responses: {
      204: { description: "Counted", body: null },
      400: problem(),
      404: problem(),
      429: problem(),
    },
  }),
};
