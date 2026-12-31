/**
 * Back-office deposits, declared once (#9657): create, the two reads
 * (a reservation's deposit or a venue's deposits for a date, and by id) and
 * the capture / refund / forfeit state transitions. The venue-member
 * `deposit-status` read lives in `deposit-status.ts`.
 *
 * The error statuses are the ones the hand-written routes declared, so their
 * problem bodies go through the `Error#` serializer. A status a handler sends
 * must be declared (#10616), so the 409 of a lost compare-and-swap race is
 * declared on the transitions; a 403 from the admin or venue guard is sent by
 * a preHandler, not a handler, and stays undeclared.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { DepositSchema, OwedRefundSchema } from "../schemas/reservation.js";
import { CreateDepositBodySchema } from "../schemas/reservation-requests.js";

export const DEPOSITS_PREFIX = "/api/v1/deposits";

const DEPOSIT_PATH = `${DEPOSITS_PREFIX}/:id` as const;

const depositParams = z.object({ id: z.string() });
/** Set once staff confirm keeping the money of a party on record as seated (#15086). */
const keepQuery = z.object({ despiteSeating: z.enum(["true"]).optional() });
const depositBody = z.object({ data: DepositSchema });

const depositNotFound = problem("Not found");
const reservationNotFound = problem("Reservation not found, or not in any venue");

/** Capture, refund and forfeit answer the moved deposit, a 404, a 409 or a 422. */
const transitionResponses = (description: string) =>
  ({
    200: { description, body: depositBody },
    404: depositNotFound,
    409: problem("The deposit was changed concurrently"),
    422: problem("Invalid state transition"),
  }) as const;

export const depositEndpoints = {
  create: defineEndpoint({
    method: "POST",
    path: DEPOSITS_PREFIX,
    body: CreateDepositBodySchema,
    responses: {
      201: { description: "Deposit created", body: depositBody },
      400: problem("Bad request"),
      404: reservationNotFound,
    },
  }),
  lookup: defineEndpoint({
    method: "GET",
    path: DEPOSITS_PREFIX,
    query: z.object({
      reservationId: z.string().optional(),
      venueId: z.string().optional(),
      date: z.string().optional(),
    }),
    responses: {
      200: {
        description: "Deposit found (or null), or the venue's deposits for the date",
        body: z.object({
          // `null` is a branch of the union: `nullable` cannot sit on an `anyOf`.
          data: z.union([DepositSchema, z.array(DepositSchema), z.null()]),
        }),
      },
      400: problem("Missing reservationId, or missing venueId/date"),
      404: reservationNotFound,
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: DEPOSIT_PATH,
    params: depositParams,
    responses: {
      200: { description: "Deposit found", body: depositBody },
      404: depositNotFound,
    },
  }),
  capture: defineEndpoint({
    method: "POST",
    path: `${DEPOSIT_PATH}/capture`,
    params: depositParams,
    query: keepQuery,
    responses: transitionResponses("Deposit applied"),
  }),
  refund: defineEndpoint({
    method: "POST",
    path: `${DEPOSIT_PATH}/refund`,
    params: depositParams,
    responses: transitionResponses("Deposit refunded"),
  }),
  forfeit: defineEndpoint({
    method: "POST",
    path: `${DEPOSIT_PATH}/forfeit`,
    params: depositParams,
    query: keepQuery,
    responses: transitionResponses("Deposit forfeited"),
  }),
  retryRefund: defineEndpoint({
    method: "POST",
    path: `${DEPOSIT_PATH}/retry-refund`,
    params: depositParams,
    responses: transitionResponses("Refund sent again, or nothing was owed"),
  }),
  settleRefund: defineEndpoint({
    method: "POST",
    path: `${DEPOSIT_PATH}/settle-refund`,
    params: depositParams,
    // The amount the admin saw: refused when something else is owed by now.
    body: z.object({ refundOwedCents: z.number().int().positive() }),
    responses: transitionResponses("Marked as paid another way"),
  }),
  owedRefunds: defineEndpoint({
    method: "GET",
    path: `${DEPOSITS_PREFIX}/owed-refunds`,
    query: z.object({ venueId: z.string() }),
    responses: {
      200: {
        description: "The venue's bookings whose guest is still owed a deposit refund",
        body: z.object({ data: z.array(OwedRefundSchema) }),
      },
      404: problem("Venue not found"),
    },
  }),
};
