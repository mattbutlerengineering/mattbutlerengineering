import { z } from "zod";
import {
  RESERVATION_TIME_UPGRADE_EXPIRED_REASONS,
  type CreateTimeUpgradeAuthorizationRequest,
  type ReservationTimeUpgradeAuthorization,
  type RevokeTimeUpgradeAuthorizationRequest,
  type TimeUpgradeAuthorizationView,
} from "../time-upgrade.js";

const SERVICE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const ReservationTimeUpgradeStatusSchema = z.enum([
  "ACTIVE",
  "WITHDRAWN",
  "EXPIRED",
  "CONSUMED",
]);

export const ReservationTimeUpgradeExpiredReasonSchema = z.enum(
  RESERVATION_TIME_UPGRADE_EXPIRED_REASONS
);

export const ReservationTimeUpgradeAuthorizationSchema: z.ZodType<ReservationTimeUpgradeAuthorization> =
  z.object({
    id: z.string().min(1),
    venueId: z.string().min(1),
    reservationId: z.string().min(1),
    status: ReservationTimeUpgradeStatusSchema,
    explicitOptIn: z.literal(true),
    serviceDate: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD serviceDate"),
    originalStartTime: IsoDateTimeSchema,
    originalEndTime: IsoDateTimeSchema,
    targetStartTime: IsoDateTimeSchema,
    targetEndTime: IsoDateTimeSchema,
    targetLocalTime: z.string().regex(LOCAL_TIME_REGEX, "Expected HH:mm targetLocalTime"),
    ianaTimezone: z.string().min(1),
    partySize: z.number().int().min(1),
    durationMinutes: z.number().int().min(15).max(720),
    version: z.number().int().min(1),
    authorizedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
    withdrawnAt: IsoDateTimeSchema.nullable(),
    withdrawalReason: z.string().max(240).nullable(),
    expiredAt: IsoDateTimeSchema.nullable(),
    expiredReason: z.string().nullable(),
    consumedAt: IsoDateTimeSchema.nullable(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  });

export const TimeUpgradeAuthorizationViewSchema: z.ZodType<TimeUpgradeAuthorizationView> = z.object(
  {
    active: ReservationTimeUpgradeAuthorizationSchema.nullable(),
    history: z.array(ReservationTimeUpgradeAuthorizationSchema),
  }
);

export const CreateTimeUpgradeAuthorizationBodySchema: z.ZodType<CreateTimeUpgradeAuthorizationRequest> =
  z
    .object({
      explicitOptIn: z.literal(true),
      serviceDate: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD serviceDate"),
      originalStartTime: IsoDateTimeSchema,
      targetStartTime: IsoDateTimeSchema,
      targetEndTime: IsoDateTimeSchema.optional(),
      targetLocalTime: z
        .string()
        .regex(LOCAL_TIME_REGEX, "Expected HH:mm targetLocalTime")
        .optional(),
      partySize: z.number().int().min(1).max(100),
      durationMinutes: z.number().int().min(15).max(720),
      expiresAt: IsoDateTimeSchema,
      venueId: z.string().min(1).optional(),
    })
    .strict();

export const RevokeTimeUpgradeAuthorizationBodySchema: z.ZodType<RevokeTimeUpgradeAuthorizationRequest> =
  z
    .object({
      reason: z.string().trim().min(1).max(240).optional(),
      expectedVersion: z.number().int().min(1).optional(),
    })
    .strict();
