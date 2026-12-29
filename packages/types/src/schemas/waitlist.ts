import { z } from "zod";

export const WaitlistJoinRequestSchema = z.object({
  venueId: z.string(),
  partySize: z.number(),
  guestName: z.string(),
  guestPhone: z.string(),
  guestEmail: z.string().optional(),
  locale: z.string().optional(),
});

export const WaitlistJoinResultSchema = z.object({
  statusToken: z.string(),
  position: z.number(),
  estimatedWaitMinutes: z.number().nullable(),
});

export const WaitlistStatusSchema = z.enum([
  "waiting",
  "notified",
  "seated",
  "expired",
  "cancelled",
]);

export const WaitlistNotificationChannelSchema = z.enum(["sms", "email"]);

export const WaitlistEstimateSchema = z.object({
  position: z.number(),
  estimatedWaitMinutes: z.number().nullable(),
  status: WaitlistStatusSchema,
  expiresAt: z.string().nullable().optional(),
});

export const WaitlistEntrySchema = z.object({
  id: z.string(),
  venueId: z.string(),
  partySize: z.number(),
  guestName: z.string(),
  guestPhone: z.string(),
  guestEmail: z.string().nullable().optional(),
  position: z.number(),
  estimatedWaitMinutes: z.number().nullable(),
  status: WaitlistStatusSchema,
  notifiedAt: z.string().nullable(),
  notifiedChannel: WaitlistNotificationChannelSchema.nullable().optional(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// ── Time-based waitlist (ADR-042) ────────────────────────────────────────────

export const TimeWaitlistStatusSchema = z.enum([
  "WAITING",
  "OFFERED",
  "CLAIMED",
  "EXPIRED",
  "CANCELLED",
]);

export const TimeWaitlistEligibleReasonSchema = z.enum(["no_table", "pacing"]);

export const TimeWaitlistEligibleSlotSchema = z.object({
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  start: z.string(),
  reason: TimeWaitlistEligibleReasonSchema,
  service: z
    .object({
      id: z.string(),
      name: z.string().min(1),
    })
    .optional(),
});

export const TimeWaitlistEligibilitySchema = z.object({
  eligible: z.boolean(),
  reason: z.string().optional(),
});

/** Longest guest name the time-based waitlist join route accepts. */
export const TIME_WAITLIST_GUEST_NAME_MAX_LENGTH = 200;

/** Longest guest phone number the time-based waitlist join route accepts. */
export const TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH = 40;

export const TimeWaitlistJoinRequestSchema = z.object({
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  requestedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  partySize: z.number().int().min(1),
  guestName: z.string().trim().min(1).max(TIME_WAITLIST_GUEST_NAME_MAX_LENGTH),
  guestPhone: z.string().trim().min(1).max(TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH),
  /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
  locale: z.string().max(35).optional(),
});

export const TimeWaitlistJoinResultSchema = z.object({
  statusToken: z.string(),
  serviceDate: z.string(),
  requestedTime: z.string(),
  partySize: z.number().int().min(1),
  status: TimeWaitlistStatusSchema,
});

export const TimeWaitlistStatusViewSchema = z.object({
  serviceDate: z.string(),
  requestedTime: z.string(),
  partySize: z.number().int().min(1),
  status: TimeWaitlistStatusSchema,
  offerExpiresAt: z.string().nullable(),
  claimToken: z.string().nullable(),
});

export const TimeWaitlistLeaveRequestSchema = z.object({
  token: z.string().min(1).max(512),
});

export const TimeWaitlistClaimRequestSchema = z.object({
  claimToken: z.string().min(1).max(256),
});

export const TimeWaitlistEntrySchema = z.object({
  id: z.string(),
  venueId: z.string(),
  serviceDate: z.string(),
  requestedTime: z.string(),
  partySize: z.number().int().min(1),
  guestName: z.string(),
  guestPhone: z.string(),
  status: TimeWaitlistStatusSchema,
  offerExpiresAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ListTimeWaitlistQuerySchema = z.object({
  venueId: z.string().min(1),
  serviceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const TimeWaitlistEligibilityQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  partySize: z.string().min(1),
});

export const TimeWaitlistStatusQuerySchema = z.object({
  token: z.string().min(1).max(512),
});
