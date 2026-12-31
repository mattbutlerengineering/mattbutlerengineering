/**
 * Guest manage-booking routes that change a reservation, declared once
 * (#10959): modify (PATCH) and cancel (DELETE). Both authenticate with the
 * manage token (`manageTokenScoped`), which the definitions deliberately do
 * not model: auth stays a server concern, so the token model is untouched.
 *
 * Every status the routes answer today is declared, so a handler that sends an
 * undeclared status or a body off the declared schema fails `tsc`.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { gateProblemBody, HOLD_SESSION_HEADER } from "./holds.js";
import {
  CancelReservationBodySchema,
  ModifyReservationBodySchema,
} from "../schemas/reservation-requests.js";
import { DepositStatusSchema, ReservationStatusSchema } from "../schemas/reservation.js";
import {
  ManagedTimeUpgradeSummarySchema,
  TimeUpgradeEligibilitySchema,
} from "../schemas/time-upgrade.js";

export const MANAGE_RESERVATION_PATH = "/public/v1/reservations/manage";

/** The guest-facing view of a reservation: the only fields a manage token may read. */
export const ManagedReservationViewSchema = z.object({
  id: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  partySize: z.number().int(),
  guestName: z.string().nullable(),
  guestEmail: z.string().nullable(),
  status: ReservationStatusSchema,
  notes: z.string().nullable(),
});

/** Guest-safe deposit view on GET /public/v1/reservations/manage (#12872). No internal or Stripe ids. */
export const ManagedDepositViewSchema = z.object({
  status: DepositStatusSchema,
  amountCents: z.number().int(),
  currency: z.string(),
  refundAmountCents: z.number().int().nullable().optional(),
  /** Refunded after the deposit was applied; at the full amount, a cancel moves no money (#15360). */
  postCaptureRefundCents: z.number().int().nullable().optional(),
  /** Set when the guest dined at an upgraded table: only this much was charged (#14805). */
  upgradeFeeChargedCents: z.number().int().nullable().optional(),
});

/**
 * GET `/public/v1/reservations/manage` success `data`. The guest page parses
 * every 200 through this schema and shows "we couldn't load your reservation"
 * on any miss, so the route's JSON has to satisfy it.
 *
 * `venue.tonightNote` is `null` when the venue has no note — the route always
 * sends the key (`nightOfVenueFields(...).tonightNote ?? null`). A missing key
 * is also accepted, for an older API that omitted it.
 */
export const ManageReservationLookupSchema = z.object({
  reservation: ManagedReservationViewSchema,
  deposit: ManagedDepositViewSchema.nullable().optional(),
  /** The party is on record as seated, so cancelling costs no fee (#15086). */
  partyCame: z.boolean().optional(),
  venue: z
    .object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      ianaTimezone: z.string(),
      phone: z.string().optional(),
      modificationCutoffHours: z.number().nullable().optional(),
      maxPartySizeChange: z.number().nullable().optional(),
      address: z
        .object({
          line1: z.string(),
          line2: z.string().optional(),
          city: z.string(),
          region: z.string(),
          postalCode: z.string(),
          country: z.string(),
        })
        .optional(),
      tonightNote: z.string().nullish(),
    })
    .nullable(),
  guestSignals: z.object({ late: z.number(), arrived: z.number() }).optional(),
  timeUpgrade: ManagedTimeUpgradeSummarySchema.nullable().optional(),
  timeUpgradeEligibility: TimeUpgradeEligibilitySchema.optional(),
  venueCancellation: z
    .object({
      refundStatus: z.enum(["none", "pending", "done", "failed"]),
      closureDate: z.string().nullable().default(null),
      closureMessage: z.string().nullable().default(null),
      offers: z.array(z.object({ id: z.string(), date: z.string(), startTime: z.string() })),
      rebooked: z.object({ startTime: z.string(), manageToken: z.string() }).nullable(),
    })
    .nullable()
    .optional(),
});

/**
 * A problem body that keeps its machine-readable `code` (e.g.
 * `RESERVATION_ALREADY_CANCELLED`, `HOLD_EXPIRED`), which the manage page
 * reads. A plain `problem()` would serialize through `Error#` and strip it.
 */
const codedProblemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.string().optional(),
  /** `details.validation` on a request-validation 400, as the shared error handler sends it. */
  details: z.unknown().optional(),
});

const coded = (description: string) => ({ description, body: codedProblemBody });

/**
 * The statuses `manageTokenScoped` sends before a handler runs: 400 token
 * missing, 401 invalid or malformed, 403 token email does not match, 410
 * expired. 404 (reservation gone) and 409 (cancelled or completed) are the
 * routes' own.
 */
const tokenInvalid = problem("Manage token invalid or malformed");
const reservationGone = coded("Reservation not found");

export const manageReservationEndpoints = {
  modify: defineEndpoint({
    method: "PATCH",
    path: MANAGE_RESERVATION_PATH,
    headers: z.object({
      [HOLD_SESSION_HEADER]: z
        .string()
        .describe("Session that owns the hold on the new slot")
        .optional(),
    }),
    body: ModifyReservationBodySchema,
    responses: {
      200: { body: z.object({ data: z.object({ reservation: ManagedReservationViewSchema }) }) },
      400: coded("Token missing, a status in the body, no changes provided, or a hold is required"),
      401: tokenInvalid,
      403: coded(
        "Manage token does not match the reservation, or the hold belongs to another session"
      ),
      404: reservationGone,
      409: coded("The reservation is cancelled or completed, or the slot is taken"),
      410: coded("Manage link or hold has expired"),
      422: {
        description: "The slot is refused by the booking gate, or pacing is exceeded",
        body: gateProblemBody,
      },
      500: coded("The change could not be saved"),
    },
  }),
  cancel: defineEndpoint({
    method: "DELETE",
    path: MANAGE_RESERVATION_PATH,
    body: CancelReservationBodySchema,
    responses: {
      200: { body: z.object({ data: z.object({ status: ReservationStatusSchema }) }) },
      400: coded("Manage token missing"),
      401: tokenInvalid,
      403: coded("Manage token does not match the reservation"),
      404: reservationGone,
      409: coded("The reservation is already cancelled or completed"),
      410: coded("Manage link has expired"),
      500: problem("The deposit refund failed and the reservation was not cancelled"),
    },
  }),
};
