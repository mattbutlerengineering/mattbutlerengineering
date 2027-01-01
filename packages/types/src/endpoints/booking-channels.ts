/**
 * Counts-only daily booking metrics (#3665), including the channel mix (#13696):
 * how many of the day's bookings arrived by each `Reservation.source`. Never a
 * reservation id or any guest PII.
 */
import { z } from "zod";
import { RESERVATION_SOURCES } from "../reservation.js";
import { BookingStepCountsSchema } from "./booking-steps.js";
import { defineEndpoint, problem } from "./define.js";
import { RESERVATIONS_PREFIX } from "./reservations.js";

export const DAILY_BOOKING_METRICS_PATH = `${RESERVATIONS_PREFIX}/metrics/daily`;

/** `unspecified` holds rows with no source (legacy) or one this list does not know. */
export const BOOKING_CHANNELS = [...RESERVATION_SOURCES, "unspecified"] as const;

export type BookingChannel = (typeof BOOKING_CHANNELS)[number];

export const BookingSourceCountsSchema = z.record(
  z.enum(BOOKING_CHANNELS),
  z.number().int().nonnegative()
);

export type BookingSourceCounts = z.infer<typeof BookingSourceCountsSchema>;

const count = z.number().int().nonnegative();

export const DailyBookingMetricsSchema = z.object({
  date: z.string(),
  venueId: z.string(),
  reservations: z.object({
    pending: count,
    confirmed: count,
    cancelled: count,
    completed: count,
    noShow: count,
  }),
  deposits: z.object({ held: count, applied: count, refunded: count, forfeited: count }),
  events: z.object({
    byKind: z.record(z.string(), count),
    rejectedTransitions: count,
  }),
  bySource: BookingSourceCountsSchema,
  /**
   * Steps of the public booking page reached on that service day (ADR-103), so a visit after
   * midnight counts on the night before. Optional while a deploy is half out.
   */
  steps: BookingStepCountsSchema.optional(),
});

export type DailyBookingMetricsBody = z.infer<typeof DailyBookingMetricsSchema>;

export const bookingChannelEndpoints = {
  daily: defineEndpoint({
    method: "GET",
    path: DAILY_BOOKING_METRICS_PATH,
    query: z.object({
      venueId: z.string().optional().describe("Venue ID"),
      date: z.string().optional().describe("YYYY-MM-DD, defaults to today at the venue"),
    }),
    responses: {
      200: {
        description: "Counts-only booking-funnel counts",
        body: z.object({ data: DailyBookingMetricsSchema }),
      },
      400: problem("Missing or invalid query parameters"),
      401: problem("Authentication required"),
      403: problem("No access to the requested venue"),
    },
  }),
};
