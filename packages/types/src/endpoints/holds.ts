/**
 * Staff-facing reservation holds, declared once (#9657): create, read, release
 * and confirm. The venue is named by the body (create) or by the hold (`:id`).
 *
 * Every status the routes answer today is declared, so a handler that sends an
 * undeclared status or a body off the declared schema fails `tsc`.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { CreateHoldBodySchema, ConfirmHoldBodySchema } from "../schemas/reservation-requests.js";
import { ReservationHoldSchema, ReservationSchema } from "../schemas/reservation.js";

export const HOLDS_PREFIX = "/api/v1/holds";

/** Header carrying the session that owns a hold. Lower-case: Node lower-cases incoming names. */
export const HOLD_SESSION_HEADER = "x-session-id";

/** Header carrying the signed token that names the guest a hold is for (#13902). */
export const GUEST_CHECKOUT_TOKEN_HEADER = "x-guest-token";

const HOLD_PATH = `${HOLDS_PREFIX}/:id` as const;

const holdParams = z.object({ id: z.string().describe("Hold ID") });

const optionalSessionHeaders = z.object({
  [HOLD_SESSION_HEADER]: z
    .string()
    .describe("Session identifier. If not provided, one will be generated.")
    .optional(),
});

const requiredSessionHeaders = z.object({
  [HOLD_SESSION_HEADER]: z.string().describe("Session identifier used when creating the hold"),
});

/**
 * The 403 `venueScoped` sends a caller who is not a member of the hold's venue
 * (and, to non-admins, for an unknown hold, so existence never leaks). One
 * fragment, reused by every holds definition; create and confirm also answer
 * 403 for their own reasons (a table of another venue, another session's hold).
 */
const venueForbidden = problem("Forbidden: no access to the hold's venue, or not the hold's owner");

const holdBody = z.object({ data: ReservationHoldSchema });

/**
 * The 422 a booking-gate refusal sends: an RFC 7807 problem plus the gate's
 * extension members (`code` and `reason`, `serviceDate` or `limits`). A plain
 * `problem()` would serialize through `Error#` and strip them, which the
 * booking UI reads, so the 422s that can carry them declare this body instead.
 * A 422 without a gate rejection (party does not fit, pacing) omits all four.
 */
export const gateProblemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.string().optional(),
  reason: z.string().optional(),
  serviceDate: z.string().optional(),
  limits: z.array(z.string()).optional(),
});

export const holdEndpoints = {
  create: defineEndpoint({
    method: "POST",
    path: HOLDS_PREFIX,
    headers: optionalSessionHeaders,
    body: CreateHoldBodySchema,
    responses: {
      201: { body: holdBody },
      400: problem(),
      403: venueForbidden,
      404: problem("Venue not found"),
      409: problem("No table available for the slot"),
      422: {
        description: "The slot is refused by the booking gate, or the party does not fit",
        body: gateProblemBody,
      },
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: HOLD_PATH,
    params: holdParams,
    responses: {
      200: { body: holdBody },
      403: venueForbidden,
      404: problem(),
    },
  }),
  release: defineEndpoint({
    method: "DELETE",
    path: HOLD_PATH,
    params: holdParams,
    headers: requiredSessionHeaders,
    responses: {
      200: { body: z.object({ success: z.boolean() }) },
      401: problem(),
      403: venueForbidden,
      404: problem(),
    },
  }),
  confirm: defineEndpoint({
    method: "POST",
    path: `${HOLD_PATH}/confirm`,
    params: holdParams,
    headers: requiredSessionHeaders,
    body: ConfirmHoldBodySchema,
    responses: {
      201: {
        body: z.object({
          data: ReservationSchema,
          manageToken: z
            .string()
            .describe("Self-service token for managing/cancelling this reservation")
            .optional(),
        }),
      },
      400: problem(),
      401: problem(),
      403: venueForbidden,
      404: problem(),
      409: problem(),
      410: problem("The hold has expired"),
      422: {
        description: "The slot is refused by the booking gate, or the pacing limit is reached",
        body: gateProblemBody,
      },
    },
  }),
};
