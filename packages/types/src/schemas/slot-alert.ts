import { z } from "zod";
import { isValidGuestPhone } from "./guest-phone.js";
import { ReservationHoldSchema } from "./reservation.js";

/** Longest guest name accepted when creating a date-specific slot alert. */
export const SLOT_ALERT_GUEST_NAME_MAX_LENGTH = 200;

/** Longest guest email accepted when creating a date-specific slot alert. */
export const SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH = 254;

/** Longest guest phone accepted when creating a date-specific slot alert. */
export const SLOT_ALERT_GUEST_PHONE_MAX_LENGTH = 40;

/** Maximum party size accepted for a slot alert. */
export const SLOT_ALERT_MAX_PARTY_SIZE = 50;

export const SlotAlertStatusSchema = z.enum([
  "WAITING",
  "NOTIFIED",
  "CLAIMED",
  "EXPIRED",
  "CANCELLED",
]);

function isRealCalendarDate(value: string): boolean {
  const parts = value.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (year === undefined || month === undefined || day === undefined) return false;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export const CreateSlotAlertBodySchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format")
      .refine(isRealCalendarDate, "Date must be a valid calendar date"),
    windowStartMin: z.number().int().min(0).max(1439),
    windowEndMin: z.number().int().min(1).max(1440),
    partySize: z.number().int().min(1).max(SLOT_ALERT_MAX_PARTY_SIZE),
    guestName: z.string().trim().min(1).max(SLOT_ALERT_GUEST_NAME_MAX_LENGTH),
    guestPhone: z
      .string()
      .trim()
      .min(1)
      .max(SLOT_ALERT_GUEST_PHONE_MAX_LENGTH)
      .refine(isValidGuestPhone, "Invalid phone number")
      .optional(),
    guestEmail: z.string().trim().email().max(SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH).optional(),
    notificationConsentAt: z.string().datetime({ offset: true }),
    /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
    locale: z.string().max(35).optional(),
  })
  .refine((data) => data.windowStartMin < data.windowEndMin, {
    message: "windowStartMin must be less than windowEndMin",
    path: ["windowEndMin"],
  })
  .refine((data) => Boolean(data.guestEmail?.trim() || data.guestPhone?.trim()), {
    message: "At least one of guestEmail or guestPhone is required",
    path: ["guestEmail"],
  });

export const SlotAlertResponseSchema = z.object({
  id: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  windowStartMin: z.number().int().min(0).max(1439),
  windowEndMin: z.number().int().min(1).max(1440),
  partySize: z.number().int().min(1),
  status: SlotAlertStatusSchema,
  createdAt: z.string(),
  manageToken: z.string().min(1).optional(),
});

export const SlotAlertStatusQuerySchema = z.object({
  token: z.string().trim().min(1).max(512).optional(),
});

export const SlotAlertStatusViewSchema = z.object({
  id: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  windowStartMin: z.number().int().min(0).max(1439),
  windowEndMin: z.number().int().min(1).max(1440),
  partySize: z.number().int().min(1),
  status: SlotAlertStatusSchema,
  notifiedAt: z.string().nullable(),
  offeredStartTime: z.string().nullable().optional(),
  expiresAt: z.string().nullable(),
  declinedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const SlotAlertDeclineRequestSchema = z.object({
  token: z.string().trim().min(1).max(512).optional(),
});

export const ClaimSlotAlertRequestSchema = z.object({
  claimToken: z.string().trim().min(1).max(256),
});

export const ClaimSlotAlertResponseSchema = z.object({
  alertId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partySize: z.number().int().min(1),
  expiresAt: z.string(),
  hold: ReservationHoldSchema,
  sessionId: z.string(),
});
