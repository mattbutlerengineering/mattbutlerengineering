import { z } from "zod";
import { TableSchema, TableStatusSchema } from "./floor-plan.js";

export { TableSchema, TableStatusSchema };

export const ReservationStatusSchema = z.enum([
  "PENDING",
  "CONFIRMED",
  "CANCELLED",
  "COMPLETED",
  "NO_SHOW",
]);

export const OccasionSchema = z.enum([
  "birthday",
  "anniversary",
  "business",
  "date_night",
  "other",
  "none",
]);

export const SeatingPreferenceSchema = z.enum([
  "booth",
  "patio",
  "bar",
  "window",
  "quiet",
  "no_preference",
]);

export const ReservationSourceSchema = z.enum([
  "direct",
  "embed",
  "qr",
  "waitlist_backfill",
  "win_back",
  "regulars_club",
  "event_proposal",
  "group_overflow",
  "guest_agent",
  "post_visit",
  "staff",
]);

/** Allowlisted booking sources accepted from unauthenticated public booking callers (#12879, #13702). */
export const PublicReservationSourceSchema = z.enum([
  "direct",
  "embed",
  "qr",
  "win_back",
  "group_overflow",
  "post_visit",
]);

export const ReservationSchema = z.object({
  id: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  durationMinutes: z.number().optional(),
  partySize: z.number(),
  status: ReservationStatusSchema,
  notes: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  cancellationNote: z.string().nullable(),
  occasion: OccasionSchema.nullable(),
  seatingPreference: SeatingPreferenceSchema.nullable(),
  guestName: z.string().nullable(),
  guestEmail: z.string().nullable(),
  guestPhone: z.string().nullable(),
  guestId: z.string().nullable(),
  userId: z.string().nullable(),
  /** Why staff booked past a soft availability limit; absent or null for an ordinary booking. */
  overrideReason: z.string().nullable().optional(),
  /** The host the guest booked on (#7892); absent or null for a staff/walk-in booking. */
  originHost: z.string().nullable().optional(),
  /** The language the guest booked in; their emails are written in it (#14727). */
  locale: z.string().optional(),
  /** Booking channel attribution (#12879); absent or null for legacy rows. */
  source: ReservationSourceSchema.nullable().optional(),
  tableId: z.string(),
  table: TableSchema.optional(),
  combinationId: z.string().nullable().optional(),
  combinedTableIds: z.array(z.string()).optional(),
  leftTableIds: z.array(z.string()).optional(),
  seatedTableIds: z.array(z.string()).optional(),
  preferredSectionId: z.string().nullable().optional(),
  guest: z
    .object({
      visitCount: z.number(),
      communicationPreference: z.string().nullable(),
      unsubscribed: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  /** RSVP tally of the live party invite (#8667); null or absent when there is none. */
  inviteRsvp: z.object({ in: z.number(), partySize: z.number() }).nullable().optional(),
  venueId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/**
 * A temporary hold on a reservation slot (`ReservationHold` in
 * availability.ts). Its Fastify schema is the hand-written `ReservationHold`
 * the holds plugin registers; a response body using this schema emits
 * `$ref: "ReservationHold#"` (see `SHARED_RESPONSE_REFS`).
 */
export const ReservationHoldSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  tableId: z.string(),
  combinationId: z.string().nullable().optional(),
  preferredSectionId: z.string().nullable().optional(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  partySize: z.number(),
  sessionId: z.string(),
  expiresAt: z.string(),
  createdAt: z.string(),
  upgradeFeeCents: z.number().int().min(0).max(2_147_483_647).nullable().optional(),
});

export const DepositStatusSchema = z.enum([
  "pending",
  "held",
  "applied",
  "refunded",
  "partial_refunded",
  "forfeited",
  "uncollectable",
]);

export const DepositSchema = z.object({
  id: z.string(),
  reservationId: z.string(),
  amountCents: z.number(),
  currency: z.string(),
  status: DepositStatusSchema,
  stripePaymentIntentId: z.string().nullable(),
  stripeCustomerId: z.string().nullable(),
  heldAt: z.string().nullable(),
  appliedAt: z.string().nullable(),
  refundedAt: z.string().nullable(),
  forfeitedAt: z.string().nullable(),
  // Optional (not just nullable) so a client validating against this schema
  // tolerates a response from an older, not-yet-redeployed server instance
  // that predates this field entirely (rolling-deploy skew).
  uncollectableAt: z.string().nullable().optional(),
  // Cumulative cents refunded (Stripe's own `amount_refunded`) AFTER this
  // deposit already reached a capture-based terminal status — e.g. a
  // dashboard-issued refund after our own capture (#5725). Same
  // rolling-deploy-skew tolerance as uncollectableAt above.
  postCaptureRefundCents: z.number().nullable().optional(),
  // What the guest is still owed after a refund failed later at their bank (#15129).
  refundOwedCents: z.number().int().nullable().optional(),
  // What the venue gave back outside Stripe after such a refund (#15136).
  refundSettledCents: z.number().int().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/**
 * The venue-member view of a deposit (`GET /reservations/:id/deposit-status`,
 * #9558): an explicit allowlist. No deposit id, reservation id, `stripe*` key,
 * client secret or card data ever belongs here. The newer fields are optional
 * for the same rolling-deploy skew as `DepositSchema`.
 */
export const DepositStatusViewSchema = z.object({
  status: DepositStatusSchema,
  amountCents: z.number().int(),
  currency: z.string(),
  heldAt: z.string().nullable(),
  appliedAt: z.string().nullable(),
  refundedAt: z.string().nullable(),
  forfeitedAt: z.string().nullable(),
  uncollectableAt: z.string().nullable().optional(),
  postCaptureRefundCents: z.number().int().nullable().optional(),
  // What the guest is still owed after a refund failed later at their bank (#15129).
  refundOwedCents: z.number().int().nullable().optional(),
  // What the venue gave back outside Stripe after such a refund (#15136).
  refundSettledCents: z.number().int().nullable().optional(),
  // Planned refund owed back to the guest for a `partial_refunded` deposit (not the full
  // amount). Written before the Stripe refund is confirmed (deposit.ts refundPartial), so
  // never present it as money already returned.
  refundAmountCents: z.number().int().nullable().optional(),
  /** Set when the guest dined at an upgraded table: only this much was charged (#14805). */
  upgradeFeeChargedCents: z.number().int().nullable().optional(),
});

export type DepositStatusView = z.infer<typeof DepositStatusViewSchema>;

/** A booking whose guest is still owed a deposit refund (#15137). No Stripe id or contact detail. */
export const OwedRefundSchema = z.object({
  reservationId: z.string(),
  guestName: z.string().nullable(),
  date: z.string(),
  refundOwedCents: z.number().int(),
  currency: z.string(),
});
export type OwedRefund = z.infer<typeof OwedRefundSchema>;
