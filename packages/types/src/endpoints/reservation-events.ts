/**
 * A reservation's event history, declared once (#9657). Staff only: the log
 * carries staff actor ids. The statuses are the ones the route declared.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";

/** Page size when `limit` is omitted; `services/reservations` `DEFAULT_EVENT_PAGE_SIZE`. */
export const RESERVATION_EVENTS_DEFAULT_LIMIT = 50;
/** Largest page; `services/reservations` `MAX_EVENT_PAGE_SIZE`. */
export const RESERVATION_EVENTS_MAX_LIMIT = 200;

/** One history entry; the venue and reservation ids stay server-side. */
export const ReservationEventSchema = z.object({
  id: z.string(),
  kind: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  /** `"agent"` when the agent made the change on behalf of the staff actor; null otherwise (#12050). */
  actedVia: z.literal("agent").nullable(),
  /** A non-PII scheduling snapshot, or null. */
  fromState: z.unknown(),
  toState: z.unknown(),
  createdAt: z.string(),
});

export const ReservationEventsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(RESERVATION_EVENTS_MAX_LIMIT)
    .default(RESERVATION_EVENTS_DEFAULT_LIMIT),
  cursor: z.string().min(1).optional(),
});

export const reservationEventEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: "/api/v1/reservations/:id/events",
    params: z.object({ id: z.string() }),
    query: ReservationEventsQuerySchema,
    responses: {
      200: {
        description: "A page of reservation events",
        body: z.object({
          data: z.array(ReservationEventSchema),
          nextCursor: z.string().nullable(),
        }),
      },
      400: problem("Invalid limit or cursor"),
      401: problem("Authentication required"),
      403: problem("No access to the reservation's venue"),
      404: problem("Reservation not found"),
    },
  }),
};
