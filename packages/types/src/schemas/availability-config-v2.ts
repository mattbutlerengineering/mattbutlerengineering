import { z } from "zod";
import {
  DurationRuleSchema,
  GUEST_MESSAGE_MAX_LENGTH,
  MAX_BUFFER_MINUTES,
  MAX_DURATION_RULES,
  MinuteSchema,
  PartyRangeSchema,
  RULE_BOOKING_TYPES,
  SERVICE_BOOKING_TYPES,
  ServiceDateSchema,
  VenueServiceSchema,
} from "./availability-config.js";

/**
 * Folded venue availability configuration — ADR-041 Stage 1 (#12835).
 *
 * Three concepts grounded in stable `VenueService` identities:
 * 1. Weekly schedules (`WeeklySchedule` + `WeeklyScheduleService`)
 * 2. Date exceptions (`DateException`: closed | different_hours | use_schedule)
 * 3. Blocks (`AvailabilityBlock` + `AvailabilityBlockTable`)
 *
 * Structural validation only (types, ranges, enums, versioned JSONB payloads).
 * Cross-row invariants (laminar date exceptions, no same-target block overlap,
 * single default weekly schedule) belong to `validateConfigV2` in
 * `@mbe/availability`.
 */

export const DATE_EXCEPTION_KINDS = ["closed", "different_hours", "use_schedule"] as const;
export const DATE_EXCEPTION_SOURCES = ["manual", "holiday", "tonight"] as const;
export const AVAILABILITY_BLOCK_TARGETS = [
  "venue",
  "service",
  "channel",
  "section",
  "table",
] as const;
export const AVAILABILITY_BLOCK_SOURCES = ["manual", "holiday", "tonight", "pause"] as const;

// Same-named schemas paired automatically by scripts/prisma-enum-drift.mjs.
export const DateExceptionKindSchema = z.enum(DATE_EXCEPTION_KINDS);
export const DateExceptionSourceSchema = z.enum(DATE_EXCEPTION_SOURCES);
export const AvailabilityBlockTargetSchema = z.enum(AVAILABILITY_BLOCK_TARGETS);
export const AvailabilityBlockSourceSchema = z.enum(AVAILABILITY_BLOCK_SOURCES);

const MINUTES_PER_DAY = 1440;
const OpeningMinuteSchema = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY - 1);

/** 0 = Sunday … 6 = Saturday. */
const WeekdayIndexSchema = z.number().int().min(0).max(6);

const IdSchema = z.string().min(1);

// ── Versioned JSONB payloads ────────────────────────────────────────────────

export const SeatingV2Schema = z.union([
  z.strictObject({ version: z.literal(1), interval: z.number().int().min(1).max(240) }),
  z.strictObject({ version: z.literal(1), fixed: z.array(MinuteSchema).min(1) }),
]);

export const BlockWindowV2Schema = z.strictObject({
  version: z.literal(1),
  from: MinuteSchema,
  to: MinuteSchema,
});

/**
 * Per-service rules bundle stored on `weekly_schedule_services.rules` and
 * `date_exceptions.services[].rules`. Carries existing `pacing`, `#10482`
 * `bufferMinutes` (`0..120`, absent reads as `0`), and `#12842` `partyRange`
 * and `durationRules`.
 */
export const ServiceRulesV2Schema = z.strictObject({
  version: z.literal(1).optional(),
  pacing: z
    .strictObject({
      covers: z.number().int().min(1),
      windowMinutes: z.number().int().min(1).max(240),
    })
    .optional(),
  /** Minutes a table stays empty after a booking of this service ends; absent reads as 0. */
  bufferMinutes: z.number().int().min(0).max(MAX_BUFFER_MINUTES).optional(),
  /** Tightens acceptable party sizes for this service; `max` may never exceed `Venue.settings.maxPartySize`. */
  partyRange: PartyRangeSchema.optional(),
  /** Per-service turn-time rules; absent or empty falls back identically to `Venue.settings.durationRules`. */
  durationRules: z.array(DurationRuleSchema).max(MAX_DURATION_RULES).optional(),
});

const ServiceHoursV2Fields = {
  opensAt: OpeningMinuteSchema,
  lastSeatingAt: MinuteSchema,
  closesAt: MinuteSchema,
  seating: SeatingV2Schema,
  bookingTypes: z.array(z.enum(SERVICE_BOOKING_TYPES)),
};

export const DateExceptionServiceV2Schema = z.object({
  venueServiceId: IdSchema,
  ...ServiceHoursV2Fields,
  rules: ServiceRulesV2Schema.optional(),
});

export const DateExceptionServicesPayloadV2Schema = z.strictObject({
  version: z.literal(1),
  services: z.array(DateExceptionServiceV2Schema),
});

// ── Rows ────────────────────────────────────────────────────────────────────

export const WeeklyScheduleSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(60),
  isDefault: z.boolean(),
  archivedAt: z.string().nullish(),
});

export const WeeklyScheduleServiceSchema = z.object({
  id: IdSchema,
  weeklyScheduleId: IdSchema,
  venueServiceId: IdSchema,
  /** 0 = Sunday … 6 = Saturday. */
  weekday: WeekdayIndexSchema,
  ...ServiceHoursV2Fields,
  rules: ServiceRulesV2Schema.optional(),
});

const DateExceptionBaseSchema = z.object({
  id: IdSchema,
  startsOn: ServiceDateSchema,
  source: DateExceptionSourceSchema.default("manual"),
  holidayKey: z.string().min(1).max(80).nullish(),
  guestMessage: z.string().max(GUEST_MESSAGE_MAX_LENGTH).nullish(),
  staffNote: z.string().max(500).nullish(),
  /** Set only when `source = tonight` (service-day boundary, informational/UI). */
  expiresAt: z.string().nullish(),
  deletedAt: z.string().nullish(),
});

export const DateExceptionSchema = z.discriminatedUnion("kind", [
  DateExceptionBaseSchema.extend({
    kind: z.literal("closed"),
    endsOn: ServiceDateSchema,
  }),
  DateExceptionBaseSchema.extend({
    kind: z.literal("different_hours"),
    endsOn: ServiceDateSchema,
    /** Null inherits baseline schedule services when `pacingCap` or `bookingOpensAt` is set. */
    services: DateExceptionServicesPayloadV2Schema.nullish(),
    /** Tonight lower-pacing cap (covers per venue pacing window); single-date only. */
    pacingCap: z.number().int().min(1).nullish(),
    /** #10481 release schedule (UTC instant). */
    bookingOpensAt: z.string().nullish(),
  }),
  DateExceptionBaseSchema.extend({
    kind: z.literal("use_schedule"),
    /** Null permitted only on `use_schedule` (future regular-hours switch). */
    endsOn: ServiceDateSchema.nullish(),
    scheduleId: IdSchema,
    /** #10481 release schedule (UTC instant). */
    bookingOpensAt: z.string().nullish(),
  }),
]);

export const AvailabilityBlockTableSchema = z.object({
  blockId: IdSchema,
  tableId: IdSchema,
});

const AvailabilityBlockBaseSchema = z.object({
  id: IdSchema,
  startsOn: ServiceDateSchema,
  /** Null = "until I reopen". */
  endsOn: ServiceDateSchema.nullish(),
  /** Empty = every day in `[startsOn, endsOn]`; non-empty = only these weekdays (0..6). */
  repeatWeekdays: z.array(WeekdayIndexSchema).default([]),
  /** Specific service dates skipped out of a repeating or range block. */
  excludedDates: z.array(ServiceDateSchema).default([]),
  /** Null = whole service day (0..2880). */
  window: BlockWindowV2Schema.nullish(),
  source: AvailabilityBlockSourceSchema.default("manual"),
  guestMessage: z.string().max(GUEST_MESSAGE_MAX_LENGTH).nullish(),
  staffNote: z.string().max(500).nullish(),
  /** Tonight blocks only: service-day boundary, set at write time. */
  expiresAt: z.string().nullish(),
  deletedAt: z.string().nullish(),
});

export const AvailabilityBlockSchema = z.discriminatedUnion("targetKind", [
  AvailabilityBlockBaseSchema.extend({
    targetKind: z.literal("venue"),
  }),
  AvailabilityBlockBaseSchema.extend({
    targetKind: z.literal("service"),
    venueServiceId: IdSchema,
  }),
  AvailabilityBlockBaseSchema.extend({
    targetKind: z.literal("channel"),
    channels: z.array(z.enum(RULE_BOOKING_TYPES)).min(1),
  }),
  AvailabilityBlockBaseSchema.extend({
    targetKind: z.literal("section"),
    sectionId: IdSchema,
  }),
  AvailabilityBlockBaseSchema.extend({
    targetKind: z.literal("table"),
    tableIds: z.array(IdSchema).default([]),
  }),
]);

/** A venue's whole V2 configuration, as flat row lists. */
export const AvailabilityConfigV2Schema = z.object({
  venueServices: z.array(VenueServiceSchema),
  weeklySchedules: z.array(WeeklyScheduleSchema),
  weeklyScheduleServices: z.array(WeeklyScheduleServiceSchema),
  dateExceptions: z.array(DateExceptionSchema),
  availabilityBlocks: z.array(AvailabilityBlockSchema),
  availabilityBlockTables: z.array(AvailabilityBlockTableSchema).default([]),
});

export type DateExceptionKind = z.infer<typeof DateExceptionKindSchema>;
export type DateExceptionSource = z.infer<typeof DateExceptionSourceSchema>;
export type AvailabilityBlockTarget = z.infer<typeof AvailabilityBlockTargetSchema>;
export type AvailabilityBlockSource = z.infer<typeof AvailabilityBlockSourceSchema>;
export type SeatingV2 = z.infer<typeof SeatingV2Schema>;
export type BlockWindowV2 = z.infer<typeof BlockWindowV2Schema>;
export type ServiceRulesV2 = z.infer<typeof ServiceRulesV2Schema>;
export type DateExceptionServiceV2 = z.infer<typeof DateExceptionServiceV2Schema>;
export type DateExceptionServicesPayloadV2 = z.infer<typeof DateExceptionServicesPayloadV2Schema>;
export type WeeklySchedule = z.infer<typeof WeeklyScheduleSchema>;
export type WeeklyScheduleService = z.infer<typeof WeeklyScheduleServiceSchema>;
export type DateException = z.infer<typeof DateExceptionSchema>;
export type AvailabilityBlock = z.infer<typeof AvailabilityBlockSchema>;
export type AvailabilityBlockTable = z.infer<typeof AvailabilityBlockTableSchema>;
export type AvailabilityConfigV2 = z.infer<typeof AvailabilityConfigV2Schema>;
