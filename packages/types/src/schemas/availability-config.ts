import { z } from "zod";

/**
 * Venue availability configuration — ADR-041 folded V2 schema (Stage 7, #12841).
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

// ── Shared vocabularies & primitives ────────────────────────────────────────

/** Channels a service is bookable on. `[]` means walk-in only. */
export const SERVICE_BOOKING_TYPES = ["online", "phone"] as const;
/** Channels a block or closure can close. */
export const RULE_BOOKING_TYPES = ["online", "phone", "waitlist"] as const;
/** Legacy wire target kind vocabulary kept for day-summary / trace / closure-overlap responses. */
export const CLOSURE_TARGET_KINDS = ["venue", "service", "booking", "tables"] as const;
export const ClosureTargetKindSchema = z.enum(CLOSURE_TARGET_KINDS);

/** The Manager's choice for a reservation a closure affects. */
export const CLOSURE_ACTIONS = ["cancel", "move", "keep_notify", "keep_silent"] as const;
export const CLOSURE_REFUND_STATUSES = ["none", "pending", "done", "failed"] as const;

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
export const ClosureActionSchema = z.enum(CLOSURE_ACTIONS);
export const ClosureRefundStatusSchema = z.enum(CLOSURE_REFUND_STATUSES);

/** Longest guest-facing message on an exception or block, in characters. */
export const GUEST_MESSAGE_MAX_LENGTH = 200;

/** A minute of a service day; up to two days so a past-midnight close fits. */
const MINUTES_IN_TWO_DAYS = 2880;
const MINUTES_PER_DAY = 1440;

export const MinuteSchema = z.number().int().min(0).max(MINUTES_IN_TWO_DAYS);
/** A service opens within its own service day. */
const OpeningMinuteSchema = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY - 1);

/** Venue-local civil date "YYYY-MM-DD". */
export const ServiceDateSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);

/** 0 = Sunday … 6 = Saturday. */
const WeekdayIndexSchema = z.number().int().min(0).max(6);

const IdSchema = z.string().min(1);

// ── Shared per-service rule limits ──────────────────────────────────────────

/** The longest buffer a service may set between seatings. */
export const MAX_BUFFER_MINUTES = 120;

/** Longest turn-time duration a single per-service duration rule may set (minutes). */
export const MAX_DURATION_RULE_MINUTES = 480;

/** Maximum number of turn-time duration rules allowed on a single service (#12842). */
export const MAX_DURATION_RULES = 20;

/** Per-service party size range tightening `Venue.settings.maxPartySize` (ADR-041, #12842). */
export const PartyRangeSchema = z
  .strictObject({
    min: z.number().int().min(1).optional(),
    max: z.number().int().min(1).optional(),
  })
  .refine((r) => r.min === undefined || r.max === undefined || r.min <= r.max, {
    message: "min must be less than or equal to max",
    path: ["max"],
  });

/** One turn-time rule mapping a party-size bracket to its seated duration in minutes (#12842). */
export const DurationRuleSchema = z
  .strictObject({
    minPartySize: z.number().int().min(1),
    maxPartySize: z.number().int().min(1),
    durationMinutes: z.number().int().min(1).max(MAX_DURATION_RULE_MINUTES),
  })
  .refine((r) => r.minPartySize <= r.maxPartySize, {
    message: "minPartySize must be less than or equal to maxPartySize",
    path: ["maxPartySize"],
  });

// ── Versioned JSONB payloads ────────────────────────────────────────────────

export const SeatingV2Schema = z.union([
  z.strictObject({ version: z.literal(1), interval: z.number().int().min(1).max(240) }),
  z.strictObject({ version: z.literal(1), fixed: z.array(MinuteSchema).min(1) }),
]);
export const SeatingSchema = SeatingV2Schema;

export const BlockWindowV2Schema = z.strictObject({
  version: z.literal(1),
  from: MinuteSchema,
  to: MinuteSchema,
});
export const WindowSchema = BlockWindowV2Schema;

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
export const ServiceRulesSchema = ServiceRulesV2Schema;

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

/** The venue-wide identity of a service ("Dinner"); everything references this, never a name. */
export const VenueServiceSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(40),
  position: z.number().int(),
  archivedAt: z.string().nullish(),
});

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

/** A venue's whole folded V2 configuration, as flat row lists. */
export const AvailabilityConfigV2Schema = z.object({
  venueServices: z.array(VenueServiceSchema),
  weeklySchedules: z.array(WeeklyScheduleSchema),
  weeklyScheduleServices: z.array(WeeklyScheduleServiceSchema),
  dateExceptions: z.array(DateExceptionSchema),
  availabilityBlocks: z.array(AvailabilityBlockSchema),
  availabilityBlockTables: z.array(AvailabilityBlockTableSchema).default([]),
});
export const AvailabilityConfigSchema = AvailabilityConfigV2Schema;

export type ClosureTargetKind = z.infer<typeof ClosureTargetKindSchema>;
export type ClosureAction = z.infer<typeof ClosureActionSchema>;
export type DateExceptionKind = z.infer<typeof DateExceptionKindSchema>;
export type DateExceptionSource = z.infer<typeof DateExceptionSourceSchema>;
export type AvailabilityBlockTarget = z.infer<typeof AvailabilityBlockTargetSchema>;
export type AvailabilityBlockSource = z.infer<typeof AvailabilityBlockSourceSchema>;
export type PartyRange = z.infer<typeof PartyRangeSchema>;
export type SeatingV2 = z.infer<typeof SeatingV2Schema>;
export type Seating = SeatingV2;
export type BlockWindowV2 = z.infer<typeof BlockWindowV2Schema>;
export type AvailabilityWindow = BlockWindowV2;
export type ServiceRulesV2 = z.infer<typeof ServiceRulesV2Schema>;
export type ServiceRules = ServiceRulesV2;
export type DateExceptionServiceV2 = z.infer<typeof DateExceptionServiceV2Schema>;
export type DateExceptionServicesPayloadV2 = z.infer<typeof DateExceptionServicesPayloadV2Schema>;
export type VenueService = z.infer<typeof VenueServiceSchema>;
export type WeeklySchedule = z.infer<typeof WeeklyScheduleSchema>;
export type WeeklyScheduleService = z.infer<typeof WeeklyScheduleServiceSchema>;
export type DateException = z.infer<typeof DateExceptionSchema>;
export type AvailabilityBlock = z.infer<typeof AvailabilityBlockSchema>;
export type AvailabilityBlockTable = z.infer<typeof AvailabilityBlockTableSchema>;
export type AvailabilityConfigV2 = z.infer<typeof AvailabilityConfigV2Schema>;
export type AvailabilityConfig = AvailabilityConfigV2;
