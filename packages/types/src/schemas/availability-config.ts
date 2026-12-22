import { z } from "zod";

/**
 * Venue availability configuration — the layered rows of ADR-030 and the
 * versioned value bundles stored in their jsonb columns.
 *
 * These schemas are structural only: types, ranges and enums. Invariants that
 * span fields or rows (services overlapping, last seating after close, one
 * regular schedule) belong to `validateConfig` in `@mbe/availability`, the one
 * place the layers meet. Every jsonb payload carries `version: 1`, so a row
 * written by a later release fails to parse instead of being misread.
 *
 * Times are minutes past the service day's local midnight (ADR-029). A service
 * that runs past midnight closes after 1440.
 *
 * See docs/features/venue-availability/architecture.md § Data model.
 */

export const SCHEDULE_KINDS = ["regular", "alternate", "holiday"] as const;
export const DATE_RULE_KINDS = [
  "special_hours",
  "closure",
  "use_schedule",
  "skip",
  "tonight",
] as const;
export const DATE_RULE_TARGETS = ["venue", "service", "booking", "tables"] as const;
/** Channels a service is bookable on. `[]` means walk-in only. */
export const SERVICE_BOOKING_TYPES = ["online", "phone"] as const;
/** Channels a date rule can close. */
export const RULE_BOOKING_TYPES = ["online", "phone", "waitlist"] as const;

/** Where a date rule came from. Holiday rules arrive in Phase 2. */
export const DATE_RULE_SOURCES = ["manual", "holiday", "tonight", "pause"] as const;
/** The Manager's choice for a reservation a closure affects. */
export const CLOSURE_ACTIONS = ["cancel", "move", "keep_notify", "keep_silent"] as const;
export const CLOSURE_REFUND_STATUSES = ["none", "pending", "done", "failed"] as const;

// Each stored enum has a same-named schema so scripts/prisma-enum-drift.mjs
// pairs it with its Prisma enum.
export const ScheduleKindSchema = z.enum(SCHEDULE_KINDS);
export const DateRuleKindSchema = z.enum(DATE_RULE_KINDS);
export const DateRuleTargetKindSchema = z.enum(DATE_RULE_TARGETS);
export const DateRuleSourceSchema = z.enum(DATE_RULE_SOURCES);
export const ClosureActionSchema = z.enum(CLOSURE_ACTIONS);
export const ClosureRefundStatusSchema = z.enum(CLOSURE_REFUND_STATUSES);

/** Longest guest-facing message on a date rule, in characters. */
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

/** 0 = Sunday … 6 = Saturday, as stored. */
const WeekdayIndexSchema = z.number().int().min(0).max(6);

const IdSchema = z.string().min(1);

// ── Versioned payloads ──────────────────────────────────────────────────────

export const SeatingSchema = z.union([
  z.strictObject({ version: z.literal(1), interval: z.number().int().min(1).max(240) }),
  z.strictObject({ version: z.literal(1), fixed: z.array(MinuteSchema).min(1) }),
]);

export const WindowSchema = z.object({
  version: z.literal(1),
  from: MinuteSchema,
  to: MinuteSchema,
});

export const RepeatSchema = z.object({
  version: z.literal(1),
  weekdays: z.array(WeekdayIndexSchema).min(1),
});

/**
 * Per-service value rules, stored in `schedule_services.rules`. Additive: a row saved before it
 * (`{}`) parses as no rules. `pacing` caps covers seated per `windowMinutes` for that service; the
 * venue cap and Tonight still apply, so it can only lower what a service accepts.
 */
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

export const ServiceRulesSchema = z.strictObject({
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

const ServiceHoursFields = {
  opensAt: OpeningMinuteSchema,
  lastSeatingAt: MinuteSchema,
  closesAt: MinuteSchema,
  seating: SeatingSchema,
  bookingTypes: z.array(z.enum(SERVICE_BOOKING_TYPES)),
};

/** Other hours a service keeps on some weekdays; those days are not on the base hours. */
export const DayHoursSetSchema = z.object({
  weekdays: z.array(WeekdayIndexSchema).min(1),
  ...ServiceHoursFields,
});

/** Versioned bundle of a row's hour sets (ADR-031). */
export const DayHoursSchema = z.object({
  version: z.literal(1),
  sets: z.array(DayHoursSetSchema),
});

export const SpecialHoursServiceSchema = z.object({
  venueServiceId: IdSchema,
  ...ServiceHoursFields,
});

export const SpecialHoursPayloadSchema = z.object({
  version: z.literal(1),
  services: z.array(SpecialHoursServiceSchema),
});

/** Exactly one Tonight change per rule: lower pacing, close early, or stop a slot. */
export const TonightPayloadSchema = z.union([
  z.strictObject({
    version: z.literal(1),
    pacing: z.strictObject({ covers: z.number().int().min(1) }),
  }),
  z.strictObject({ version: z.literal(1), closeAt: MinuteSchema }),
  z.strictObject({
    version: z.literal(1),
    stop: z.strictObject({ from: MinuteSchema, to: MinuteSchema }),
  }),
]);

// ── Rows ────────────────────────────────────────────────────────────────────

export const ScheduleSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(60),
  kind: ScheduleKindSchema,
  isRegular: z.boolean(),
  archivedAt: z.string().nullish(),
});

/** The venue-wide identity of a service ("Dinner"); everything references this, never a name. */
export const VenueServiceSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(40),
  position: z.number().int(),
  archivedAt: z.string().nullish(),
});

export const ScheduleServiceSchema = z.object({
  id: IdSchema,
  scheduleId: IdSchema,
  venueServiceId: IdSchema,
  ...ServiceHoursFields,
  /** Days the base hours apply on; [] = every day the assignment covers, less the days a set claims. */
  weekdays: z.array(WeekdayIndexSchema).default([]),
  /** Other hours on some weekdays; absent reads as no sets, so stored rows and old inverses parse. */
  dayHours: DayHoursSchema.default({ version: 1, sets: [] }),
  /** Per-service rules; absent reads as none, so stored rows and old inverses parse. */
  rules: ServiceRulesSchema.optional(),
});

export const ScheduleAssignmentSchema = z.object({
  id: IdSchema,
  scheduleId: IdSchema,
  weekdays: z.array(WeekdayIndexSchema).min(1),
  startsOn: ServiceDateSchema.nullish(),
  endsOn: ServiceDateSchema.nullish(),
  /** Larger wins where assignments overlap. */
  precedence: z.number().int(),
});

const DateRuleBase = z.object({
  id: IdSchema,
  targetKind: DateRuleTargetKindSchema,
  venueServiceId: IdSchema.nullish(),
  bookingTypes: z.array(z.enum(RULE_BOOKING_TYPES)).nullish(),
  tableIds: z.array(IdSchema).nullish(),
  /**
   * Set on a section closure (`kind: closure`, `targetKind: tables`): its tables are the section's
   * tables right now (ADR-032). `tableIds` is derived from it on read and ignored on write.
   */
  sectionId: IdSchema.nullish(),
  startsOn: ServiceDateSchema,
  /** `null` means "until I reopen". */
  endsOn: ServiceDateSchema.nullish(),
  repeat: RepeatSchema.nullish(),
  /** `null` means the whole service day. */
  window: WindowSchema.nullish(),
  seriesId: IdSchema.nullish(),
  guestMessage: z.string().max(GUEST_MESSAGE_MAX_LENGTH).nullish(),
  staffNote: z.string().max(500).nullish(),
  /**
   * Set on a closure the Pause dialog made. Only a marked pause shows its end and offers Resume in
   * the shell pill and banner; a closure made by Close... never does, so Resume cannot delete it.
   */
  origin: z.literal("pause").nullish(),
});

export const DateRuleSchema = z.discriminatedUnion("kind", [
  DateRuleBase.extend({
    kind: z.literal("special_hours"),
    payload: SpecialHoursPayloadSchema,
  }),
  DateRuleBase.extend({ kind: z.literal("closure") }),
  DateRuleBase.extend({ kind: z.literal("use_schedule"), useScheduleId: IdSchema }),
  DateRuleBase.extend({ kind: z.literal("skip") }),
  DateRuleBase.extend({
    kind: z.literal("tonight"),
    payload: TonightPayloadSchema,
    expiresAt: z.string().nullish(),
  }),
]);

/** A venue's whole configuration, as flat row lists — issue paths index into these. */
export const AvailabilityConfigSchema = z.object({
  schedules: z.array(ScheduleSchema),
  venueServices: z.array(VenueServiceSchema),
  scheduleServices: z.array(ScheduleServiceSchema),
  assignments: z.array(ScheduleAssignmentSchema),
  dateRules: z.array(DateRuleSchema),
});

export type DayHoursSet = z.infer<typeof DayHoursSetSchema>;
export type PartyRange = z.infer<typeof PartyRangeSchema>;
export type ServiceRules = z.infer<typeof ServiceRulesSchema>;
export type DayHours = z.infer<typeof DayHoursSchema>;
export type Seating = z.infer<typeof SeatingSchema>;
export type AvailabilityWindow = z.infer<typeof WindowSchema>;
export type Repeat = z.infer<typeof RepeatSchema>;
export type SpecialHoursService = z.infer<typeof SpecialHoursServiceSchema>;
export type SpecialHoursPayload = z.infer<typeof SpecialHoursPayloadSchema>;
export type TonightPayload = z.infer<typeof TonightPayloadSchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;
export type VenueService = z.infer<typeof VenueServiceSchema>;
export type ScheduleService = z.infer<typeof ScheduleServiceSchema>;
export type ScheduleAssignment = z.infer<typeof ScheduleAssignmentSchema>;
export type DateRule = z.infer<typeof DateRuleSchema>;
export type AvailabilityConfig = z.infer<typeof AvailabilityConfigSchema>;
export type ClosureAction = z.infer<typeof ClosureActionSchema>;
