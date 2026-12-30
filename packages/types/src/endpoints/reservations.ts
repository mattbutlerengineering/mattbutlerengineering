/**
 * The reservations domain's routes, declared once: the read routes (#10714) —
 * the staff list, the caller's own list (`/me`) and get-by-id — and the
 * mutating routes (#10715): walk-in, create, update and cancel.
 *
 * Every status the routes answer today is declared, so a handler that sends an
 * undeclared status or a body off the declared schema fails `tsc`.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { gateProblemBody } from "./holds.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import { ReservationSchema } from "../schemas/reservation.js";
import {
  ListReservationsQuerySchema,
  ListMyReservationsQuerySchema,
  WalkInBodySchema,
  CreateReservationBodySchema,
  UpdateReservationBodySchema,
} from "../schemas/reservation-requests.js";

/** Mounted at this prefix by the reservations service (ADR-007 /api/v1 versioning). */
export const RESERVATIONS_PREFIX = "/api/v1/reservations";

const authRequired = problem("Authentication required");
const serverError = problem("Internal server error");
const reservationBody = z.object({ data: ReservationSchema });
const reservationParams = z.object({ id: z.string().describe("Unique reservation identifier") });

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
  walkIn: defineEndpoint({
    method: "POST",
    path: `${RESERVATIONS_PREFIX}/walk-in`,
    body: WalkInBodySchema,
    responses: {
      201: { description: "Walk-in reservation created successfully", body: reservationBody },
      400: problem("Unknown guest for this venue"),
      401: authRequired,
      403: problem("Caller is not a member of the venue, or the table belongs to another venue"),
      409: problem("Table is not available, or the waitlist party is no longer waiting"),
      422: problem("Party does not fit the table"),
      500: serverError,
    },
  }),
  create: defineEndpoint({
    method: "POST",
    path: RESERVATIONS_PREFIX,
    body: CreateReservationBodySchema,
    responses: {
      201: { description: "Reservation created successfully", body: reservationBody },
      400: problem("Invalid request body, unknown guest for this venue"),
      401: authRequired,
      403: problem("Caller is not a member of the body's venueId, or the table is another venue's"),
      409: problem("Conflict with existing reservation or hold"),
      422: {
        description: "The slot is refused by the booking gate, or the party does not fit",
        body: gateProblemBody,
      },
      500: serverError,
    },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: `${RESERVATIONS_PREFIX}/:id`,
    params: reservationParams,
    body: UpdateReservationBodySchema,
    responses: {
      200: {
        description: "Reservation updated successfully",
        body: z.object({
          data: ReservationSchema,
          // Set on a NO_SHOW transition when something non-fatal needs staff
          // attention (deposit still pending, or written off) (#5719), and on a
          // move past the deposit's card hold (#14695).
          warning: z.string().optional(),
          // Lets a client word the warning in the reader's language. A string, so a
          // client keeps a saved change when a newer server sends a code it does not know.
          warningCode: z.string().optional(),
        }),
      },
      400: problem("Invalid request"),
      401: authRequired,
      403: problem("Not the reservation's guest or venue member, or the table is another venue's"),
      404: problem("Reservation not found"),
      409: {
        description: "Conflict with existing reservation or hold",
        // Extends the RFC 7807 problem with the machine-readable `code`
        // (e.g. PARTY_SIZE_DEPOSIT_HELD, #2998); a bare problem() would strip it.
        body: z.object({
          type: z.string(),
          title: z.string(),
          status: z.number().int(),
          detail: z.string(),
          instance: z.string().optional(),
          code: z.string().optional(),
        }),
      },
      422: {
        description: "The change is refused by the booking gate, or the party does not fit",
        body: gateProblemBody,
      },
      500: serverError,
    },
  }),
  cancel: defineEndpoint({
    method: "DELETE",
    path: `${RESERVATIONS_PREFIX}/:id`,
    params: reservationParams,
    responses: {
      200: { description: "Reservation cancelled successfully", body: reservationBody },
      401: authRequired,
      403: problem("Not the reservation's guest or venue member"),
      404: problem("Reservation not found"),
      409: problem("The reservation cannot be cancelled from its current state"),
      500: serverError,
    },
  }),
};
