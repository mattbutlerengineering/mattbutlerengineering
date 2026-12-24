import { z } from "zod";
import {
  RESERVATION_TIME_UPGRADE_EXPIRED_REASONS,
  TIME_UPGRADE_CHANGE_REASONS,
  TIME_UPGRADE_MODES,
  TIME_UPGRADE_NOTIFICATION_CHANNELS,
  TIME_UPGRADE_NOTIFICATION_STATUSES,
  type AcknowledgeTimeUpgradeFollowUpRequest,
  type CreateTimeUpgradeAuthorizationRequest,
  type ManagedTimeUpgradeSummary,
  type ReservationTimeUpgradeAuthorization,
  type RevokeTimeUpgradeAuthorizationRequest,
  type SetVenueTimeUpgradeModeRequest,
  type TimeUpgradeAuthorizationCounts,
  type TimeUpgradeAuthorizationView,
  type TimeUpgradeChangeSummary,
  type TimeUpgradeCompletedCoverCounts,
  type TimeUpgradeEligibility,
  type TimeUpgradeNotificationCounts,
  type TimeUpgradeNotificationSummary,
  type TimeUpgradePilotDayReport,
  type TimeUpgradePilotReport,
  type TimeUpgradePreferredMatchCounts,
  type VenueTimeUpgradeSettings,
} from "../time-upgrade.js";

const SERVICE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const TimeUpgradeModeSchema = z.enum(TIME_UPGRADE_MODES);

export const TimeUpgradeNotificationChannelSchema = z.enum(TIME_UPGRADE_NOTIFICATION_CHANNELS);

export const TimeUpgradeEligibilitySchema: z.ZodType<TimeUpgradeEligibility> = z.object({
  eligible: z.boolean(),
  reason: z.string().min(1).optional(),
  cutoffAt: IsoDateTimeSchema.optional(),
  notificationChannels: z.array(TimeUpgradeNotificationChannelSchema),
});

export const TimeUpgradeNotificationStatusSchema = z.enum(TIME_UPGRADE_NOTIFICATION_STATUSES);

export const TimeUpgradeChangeReasonSchema = z.enum(TIME_UPGRADE_CHANGE_REASONS);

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

export const VenueTimeUpgradeSettingsSchema: z.ZodType<VenueTimeUpgradeSettings> = z.object({
  venueId: z.string().min(1),
  timeUpgradeMode: TimeUpgradeModeSchema,
  canManage: z.boolean(),
  canPause: z.boolean(),
  activeAuthorizations: z.number().int().min(0),
  pendingNotifications: z.number().int().min(0),
  failedNotifications: z.number().int().min(0),
  updatedAt: IsoDateTimeSchema,
});

export const SetVenueTimeUpgradeModeBodySchema: z.ZodType<SetVenueTimeUpgradeModeRequest> = z
  .object({
    timeUpgradeMode: TimeUpgradeModeSchema,
  })
  .strict();

export const TimeUpgradeNotificationSummarySchema: z.ZodType<TimeUpgradeNotificationSummary> =
  z.object({
    status: TimeUpgradeNotificationStatusSchema,
    attempts: z.number().int().min(0),
    lastError: z.string().nullable(),
    sentAt: IsoDateTimeSchema.nullable(),
    updatedAt: IsoDateTimeSchema,
    deliveredChannels: z.array(TimeUpgradeNotificationChannelSchema).optional(),
    failedChannels: z.array(TimeUpgradeNotificationChannelSchema).optional(),
    suppressedReason: z.string().nullable().optional(),
    manualFollowUpAt: IsoDateTimeSchema.nullable().optional(),
    manualFollowUpNote: z.string().max(240).nullable().optional(),
  });

export const AcknowledgeTimeUpgradeFollowUpBodySchema: z.ZodType<AcknowledgeTimeUpgradeFollowUpRequest> =
  z
    .object({
      note: z.string().trim().min(1).max(240).optional(),
    })
    .strict();

export const TimeUpgradeChangeSummarySchema: z.ZodType<TimeUpgradeChangeSummary> = z.object({
  authorizationId: z.string().min(1),
  reservationId: z.string().min(1),
  serviceDate: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD serviceDate"),
  status: ReservationTimeUpgradeStatusSchema,
  originalStartTime: IsoDateTimeSchema,
  originalEndTime: IsoDateTimeSchema,
  currentStartTime: IsoDateTimeSchema,
  currentEndTime: IsoDateTimeSchema,
  targetStartTime: IsoDateTimeSchema,
  targetEndTime: IsoDateTimeSchema,
  targetLocalTime: z.string().regex(LOCAL_TIME_REGEX, "Expected HH:mm targetLocalTime"),
  ianaTimezone: z.string().min(1),
  partySize: z.number().int().min(1),
  durationMinutes: z.number().int().min(15).max(720),
  originalTableId: z.string().nullable(),
  currentTableId: z.string().min(1),
  reservationStatus: z.string().min(1),
  reason: TimeUpgradeChangeReasonSchema,
  detailReason: z.string().nullable(),
  changedAt: IsoDateTimeSchema,
  consistent: z.boolean(),
  notification: TimeUpgradeNotificationSummarySchema.nullable(),
});

export const TimeUpgradePreferredMatchCountsSchema: z.ZodType<TimeUpgradePreferredMatchCounts> =
  z.object({
    moved: z.number().int().min(0),
    observedMatch: z.number().int().min(0),
    observedNoMatch: z.number().int().min(0),
    noMatch: z.number().int().min(0),
    stale: z.number().int().min(0),
    skippedRecursion: z.number().int().min(0),
  });

export const TimeUpgradeCompletedCoverCountsSchema: z.ZodType<TimeUpgradeCompletedCoverCounts> =
  z.object({
    total: z.number().int().min(0),
    upgraded: z.number().int().min(0),
    direct: z.number().int().min(0),
    subsequent: z.number().int().min(0),
  });

export const TimeUpgradeAuthorizationCountsSchema: z.ZodType<TimeUpgradeAuthorizationCounts> =
  z.object({
    active: z.number().int().min(0),
    consumed: z.number().int().min(0),
    withdrawn: z.number().int().min(0),
    expired: z.number().int().min(0),
  });

export const TimeUpgradeNotificationCountsSchema: z.ZodType<TimeUpgradeNotificationCounts> =
  z.object({
    pending: z.number().int().min(0),
    processing: z.number().int().min(0),
    sent: z.number().int().min(0),
    failed: z.number().int().min(0),
    cancelled: z.number().int().min(0),
  });

export const TimeUpgradePilotDayReportSchema: z.ZodType<TimeUpgradePilotDayReport> = z.object({
  serviceDate: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD serviceDate"),
  preferredTimeMatches: TimeUpgradePreferredMatchCountsSchema,
  directFills: z.number().int().min(0),
  subsequentReservations: z.number().int().min(0),
  futureRequestOffers: z.number().int().min(0),
  futureRequestClaims: z.number().int().min(0),
  futureRequestCompletedCovers: z.number().int().min(0),
  completedCovers: TimeUpgradeCompletedCoverCountsSchema,
  authorizations: TimeUpgradeAuthorizationCountsSchema,
  notifications: TimeUpgradeNotificationCountsSchema,
});

export const TimeUpgradePilotReportSchema: z.ZodType<TimeUpgradePilotReport> = z.object({
  venueId: z.string().min(1),
  from: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD from date"),
  to: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD to date"),
  timeUpgradeMode: TimeUpgradeModeSchema,
  preferredTimeMatches: TimeUpgradePreferredMatchCountsSchema,
  directFills: z.number().int().min(0),
  subsequentReservations: z.number().int().min(0),
  futureRequestOffers: z.number().int().min(0),
  futureRequestClaims: z.number().int().min(0),
  futureRequestCompletedCovers: z.number().int().min(0),
  completedCovers: TimeUpgradeCompletedCoverCountsSchema,
  authorizations: TimeUpgradeAuthorizationCountsSchema,
  notifications: TimeUpgradeNotificationCountsSchema,
  byServiceDate: z.array(TimeUpgradePilotDayReportSchema),
});

export const ManagedTimeUpgradeSummarySchema: z.ZodType<ManagedTimeUpgradeSummary> = z.object({
  status: z.enum(["moved", "active", "withdrawn", "expired"]),
  originalStartTime: IsoDateTimeSchema,
  originalEndTime: IsoDateTimeSchema,
  targetStartTime: IsoDateTimeSchema,
  targetEndTime: IsoDateTimeSchema,
  targetLocalTime: z.string().regex(LOCAL_TIME_REGEX, "Expected HH:mm targetLocalTime"),
  ianaTimezone: z.string().min(1),
  changedAt: IsoDateTimeSchema,
});

export const TimeUpgradeChangesQuerySchema = z.object({
  date: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD date").optional(),
  reservationId: z.string().min(1).optional(),
  status: ReservationTimeUpgradeStatusSchema.optional(),
  notificationStatus: TimeUpgradeNotificationStatusSchema.optional(),
});

export const TimeUpgradeReportQuerySchema = z.object({
  from: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD from date").optional(),
  to: z.string().regex(SERVICE_DATE_REGEX, "Expected YYYY-MM-DD to date").optional(),
});
