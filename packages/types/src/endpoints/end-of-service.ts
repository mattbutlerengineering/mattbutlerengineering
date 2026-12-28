/**
 * The end-of-service summary, declared once (#9482). Counts only: never a
 * reservation id, guest name, email or phone. Mounted beside the booking
 * metrics under the reservations prefix.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { ServiceDateSchema } from "../schemas/availability-config.js";
import { ReservationSourceSchema } from "../schemas/reservation.js";

export const END_OF_SERVICE_PATH = "/api/v1/reservations/metrics/end-of-service";

export const EndOfServiceQuerySchema = z.object({
  venueId: z.string().describe("Venue ID"),
  date: ServiceDateSchema.optional().describe(
    "Service date, YYYY-MM-DD; defaults to today in the venue's time zone"
  ),
});

export const ChannelAttributionEntrySchema = z.object({
  source: ReservationSourceSchema,
  covers: z.number().int().nonnegative(),
  reservations: z.number().int().nonnegative(),
  depositCents: z.number().int().nonnegative(),
});

export type ChannelAttributionEntry = z.infer<typeof ChannelAttributionEntrySchema>;

export const ChannelAttributionSummarySchema = z.object({
  /** Completed covers arriving from direct guest channels (excluding staff/walk-ins). */
  directCovers: z.number().int().nonnegative(),
  /** Charged deposit revenue, less refunds (in cents), from direct guest channels. */
  directDepositCents: z.number().int().nonnegative(),
  /** Total charged deposit revenue, less refunds (in cents), across all completed bookings. */
  totalDepositCents: z.number().int().nonnegative(),
  /** Per-channel counts and deposit totals for attributed completed bookings. */
  bySource: z.array(ChannelAttributionEntrySchema),
});

export type ChannelAttributionSummary = z.infer<typeof ChannelAttributionSummarySchema>;

export const EndOfServiceSummarySchema = z.object({
  date: ServiceDateSchema,
  venueId: z.string(),
  /** Sum of party sizes of completed reservations. */
  covers: z.number().int().nonnegative(),
  /** Completed reservations (one completed seating each). */
  tableTurns: z.number().int().nonnegative(),
  noShows: z.number().int().nonnegative(),
  /** Reserved for the Lost Demand Ledger (#9484); always null until it lands. */
  turnedAway: z.number().int().nonnegative().nullable(),
  /** Average of every guest rating for the service date; null when none was left. */
  averageRating: z.number().min(1).max(5).nullable().optional(),
  /** Booking channel attribution and deposit revenue breakdown (#12879). */
  attribution: ChannelAttributionSummarySchema.optional(),
});

export type EndOfServiceSummary = z.infer<typeof EndOfServiceSummarySchema>;

export const endOfServiceEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: END_OF_SERVICE_PATH,
    query: EndOfServiceQuerySchema,
    responses: {
      200: {
        description: "Counts-only summary for the service date",
        body: z.object({ data: EndOfServiceSummarySchema }),
      },
      400: problem("Missing venueId or invalid date"),
      401: problem("Authentication required"),
      403: problem("No access to the requested venue"),
    },
  }),
};
