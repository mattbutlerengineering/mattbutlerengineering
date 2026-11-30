/**
 * The reservations domain's read routes, declared once (#10714): the staff list,
 * the caller's own list (`/me`) and get-by-id. The mutating routes follow in a
 * later change; this file is the home for them.
 *
 * Every status the routes answer today is declared, so a handler that sends an
 * undeclared status or a body off the declared schema fails `tsc`.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import { ReservationSchema } from "../schemas/reservation.js";
import {
  ListReservationsQuerySchema,
  ListMyReservationsQuerySchema,
} from "../schemas/reservation-requests.js";

/** Mounted at this prefix by the reservations service (ADR-007 /api/v1 versioning). */
export const RESERVATIONS_PREFIX = "/api/v1/reservations";

const authRequired = problem("Authentication required");

export const reservationsEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: RESERVATIONS_PREFIX,
    query: ListReservationsQuerySchema,
    responses: {
      200: {
        description: "Successful response with paginated reservation list",
        body: paginatedResponseSchema(ReservationSchema),
      },
      401: authRequired,
      403: problem("Caller is not a member of the venue the list is scoped to"),
    },
  }),
  getMine: defineEndpoint({
    method: "GET",
    path: `${RESERVATIONS_PREFIX}/me`,
    query: ListMyReservationsQuerySchema,
    responses: {
      200: {
        description: "User's reservations",
        body: paginatedResponseSchema(ReservationSchema),
      },
      401: authRequired,
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: `${RESERVATIONS_PREFIX}/:id`,
    params: z.object({ id: z.string().describe("Unique reservation identifier") }),
    responses: {
      200: { description: "Reservation found", body: z.object({ data: ReservationSchema }) },
      401: authRequired,
      403: problem("Caller is neither a venue member nor the reservation's guest"),
      404: problem("Reservation not found"),
    },
  }),
};
