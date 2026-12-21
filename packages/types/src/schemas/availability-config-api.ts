import { z } from "zod";
import {
  AvailabilityConfigSchema,
  ClosureActionSchema,
  DateRuleSchema,
  DateRuleTargetKindSchema,
  GUEST_MESSAGE_MAX_LENGTH,
  MinuteSchema,
  RepeatSchema,
  RULE_BOOKING_TYPES,
  ScheduleAssignmentSchema,
  ScheduleSchema,
  ScheduleServiceSchema,
  SeatingSchema,
  ServiceDateSchema,
  VenueServiceSchema,
  WindowSchema,
} from "./availability-config.js";

/**
 * Wire contract of the availability config API (docs/features/
 * venue-availability/architecture.md § Reservations HTTP): `GET`/`PUT
 * …/availability/config` and `GET …/availability/days`.
 */

const IdListSchema = z.array(z.string().min(1));

/**
 * A schedule-service row on the PUT body. Unlike `ScheduleServiceSchema` (stored
 * rows and History inverses, where an absent day scope reads as none so entries
 * saved before it still parse), `weekdays` and `dayHours` are required here: a
 * client that omits them (one built before day scope) would otherwise save "no
 * scope" over a varied week, and the version compare-and-set cannot stop a
 * client that loaded the varied week. It gets a 422 instead.
 */
export const ScheduleServiceRequestSchema = ScheduleServiceSchema.extend({
  weekdays: ScheduleServiceSchema.shape.weekdays.removeDefault(),
  dayHours: ScheduleServiceSchema.shape.dayHours.removeDefault(),
});

/**
 * Row operations against the venue's configuration, by table. An upserted row
 * replaces the stored row with the same id, or is created. Removing a schedule
 * or a venue service archives it (other rows reference it); removing a
 * schedule service or an assignment deletes it; removing a date rule
 * soft-deletes it.
 */
export const AvailabilityConfigChangesSchema = z.object({
  upsert: z
    .object({
      schedules: z.array(ScheduleSchema).optional(),
      venueServices: z.array(VenueServiceSchema).optional(),
      scheduleServices: z.array(ScheduleServiceRequestSchema).optional(),
      assignments: z.array(ScheduleAssignmentSchema).optional(),
      dateRules: z.array(DateRuleSchema).optional(),
    })
    .default({}),
  remove: z
    .object({
      schedules: IdListSchema.optional(),
      venueServices: IdListSchema.optional(),
      scheduleServices: IdListSchema.optional(),
      assignments: IdListSchema.optional(),
      dateRules: IdListSchema.optional(),
    })
    .default({}),
});

/**
 * What to do with dates in scope that already have their own hours change
 * (special hours or a use-schedule rule): `keep` theirs, or `replace` them.
 * The scope is the dates a new or edited dated rule covers, or, for an edit
 * to a schedule's services or assignments, the future dates that schedule
 * runs ("everywhere it is used"). Replaced dates get `skip` rows; no stored
 * rule's range is rewritten.
 */
export const SCOPE_CONFLICT_MODES = ["keep", "replace"] as const;
export const ScopeConflictModeSchema = z.enum(SCOPE_CONFLICT_MODES);

export const PutAvailabilityConfigBodySchema = z.object({
  /** The `version` the client read; a stale one is refused with 409 `version-conflict`. */
  expectedVersion: z.number().int().min(0),
  changes: AvailabilityConfigChangesSchema,
  scopeConflicts: ScopeConflictModeSchema.default("keep"),
});

/**
 * Where the returned config came from, chosen exactly as the live listing
 * chooses it: the venue's rows (a live regular schedule); derived from the
 * legacy `operatingHours` column, read leniently (`legacyNotes` lists the days
 * it closed and the values it coerced); `empty` (no hours: closed every day);
 * or `unreadable` (not even the lenient reader can read it, so guests see it
 * closed too; `legacyProblem` says why). Stored rows always come along. A
 * save always writes rows.
 */
export const AVAILABILITY_CONFIG_SOURCES = ["rows", "legacy", "empty", "unreadable"] as const;
export const AvailabilityConfigSourceSchema = z.enum(AVAILABILITY_CONFIG_SOURCES);

export const AvailabilityConfigStateSchema = z.object({
  config: AvailabilityConfigSchema,
  /** `Venue.availabilityVersion`; send it back as `expectedVersion`. */
  version: z.number().int(),
  source: AvailabilityConfigSourceSchema,
  /** `rows` the backfill wrote that no one has saved over yet (F11's "carried over" banner); absent otherwise. */
  migrated: z.literal(true).optional(),
  /** `legacy` only: days the lenient reader closed, and values it coerced. */
  legacyNotes: z
    .object({ unreadableDays: z.array(z.string()), coercions: z.array(z.string()) })
    .optional(),
  /** `unreadable` only: why not even the lenient reader could read the hours. */
  legacyProblem: z.object({ reason: z.string(), detail: z.string() }).optional(),
});

export const AvailabilityConfigSaveResultSchema = z.object({
  version: z.number().int(),
  changeId: z.string(),
});

/**
 * A change's stable code and the facts its sentence is made of. The server writes `config_saved`,
 * `closure_saved`, `close_early_saved`, `closure_reopened`, `tonight_pause_online`,
 * `tonight_close_early`, `tonight_stop_window`, `tonight_block_tables`, `tonight_pacing`,
 * `tonight_ended`, `section_closure_materialised` and `regular_week_changed`; the client maps each to its own catalog keys. The wire accepts any string, so a
 * newer server's code reads as unknown (the English `summary` is shown) rather than failing the
 * response, and the fields are flat and optional: a code missing a field its sentence needs is
 * shown as `summary` too.
 */
export const AvailabilityChangeDetailSchema = z.object({
  code: z.string(),
  /** The change undid the one the code names (`Reverted: …`). */
  reverted: z.boolean().optional(),
  /** `regular_week_changed`: the weekdays whose hours changed (with `startsOn`). */
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
  /** `config_saved`: rows added, changed and removed. */
  added: z.number().int().optional(),
  changed: z.number().int().optional(),
  removed: z.number().int().optional(),
  /** `closure_saved`, `close_early_saved`, `closure_reopened`: the rule's first and last day. */
  startsOn: ServiceDateSchema.optional(),
  endsOn: ServiceDateSchema.nullish(),
  /** `closure_saved`, `close_early_saved`: what happened to the bookings it touched. */
  cancelled: z.number().int().optional(),
  moved: z.number().int().optional(),
  kept: z.number().int().optional(),
  /** `tonight_block_tables`: how many tables. */
  tables: z.number().int().optional(),
  /** `tonight_pacing`: the cover limit. */
  covers: z.number().int().optional(),
});

/** The audit row a 409 `version-conflict` names as the change that won. */
export const AvailabilityChangeSummarySchema = z.object({
  id: z.string(),
  actorId: z.string(),
  at: z.string(),
  kind: z.string(),
  /** English, kept for older clients and for rows stored before `detail`. */
  summary: z.string(),
  /**
   * The same change as a stable code plus data, for a client to word in its own language. Absent
   * or `null` on older servers and on rows stored before it; the client then shows `summary`.
   */
  detail: AvailabilityChangeDetailSchema.nullish(),
});

/**
 * Most changes one version-conflict names. A draft older than this many versions gets the newest
 * ones plus the true `total`, which bounds the query and the body however stale the draft is.
 */
export const CONFLICT_CHANGES_MAX = 10;

/** The changes between a draft's version and the current one, for a conflict to name. */
export const ConflictChangesSinceSchema = z.object({
  /** How many versions passed since the draft's: the true count, named or not. */
  total: z.number().int().min(1),
  /** The newest changes among them, newest first, at most `CONFLICT_CHANGES_MAX`. */
  changes: z.array(AvailabilityChangeSummarySchema).max(CONFLICT_CHANGES_MAX),
});

/** What a saved closure or close-early did to the bookings it touched; the History drawer words it. */
export const AvailabilityChangeOutcomeSchema = z.object({
  cancelled: z.number().int(),
  moved: z.number().int(),
  kept: z.number().int(),
  /** A close-early (Tonight) rather than a closure. */
  closeEarly: z.boolean(),
  /** The saved rule's own first and last day; `endsOn` null means it has no end. Absent on older rows. */
  startsOn: ServiceDateSchema.optional(),
  endsOn: ServiceDateSchema.nullish(),
});

/** One row of the history drawer: the audit row, plus whether undo is still on offer. */
export const AvailabilityChangeEntrySchema = AvailabilityChangeSummarySchema.extend({
  /** First and last service dates the change can alter; `null` end means onward. */
  affectedFrom: ServiceDateSchema.nullable(),
  affectedTo: ServiceDateSchema.nullable(),
  /** Whether guests were told; a change that told them can never be undone. */
  notifiedGuests: z.boolean(),
  /** The change that undid this one. */
  revertedById: z.string().nullable(),
  /** `Revert` is offered only on the newest change, and only when it told no guest. */
  revertible: z.boolean(),
  /**
   * Counts for a saved closure; `null` for any other change and for rows saved before they were
   * recorded. Optional so a client talking to an older API falls back to `summary`.
   */
  outcome: AvailabilityChangeOutcomeSchema.nullish(),
  /**
   * The person's display name, snapshotted when the change was made; never an email. `null` on
   * rows saved before names were recorded. Optional so a client talking to an older API still
   * works (History then says "a teammate").
   */
  actorName: z.string().nullish(),
  /**
   * `"agent"` when the chat agent made the change with the staff member's own token (the actor is
   * still that staff member); `null` for a change made by hand. Optional so a client talking to an
   * older API still works.
   */
  actedVia: z.literal("agent").nullish(),
  /**
   * ADR-041 inverse schema version (`1` = pre-fold read-only, `2` = post-fold).
   * Optional so a client talking to an older API still works.
   */
  inverseVersion: z.number().int().nullish(),
});

/** Most entries one `GET …/availability/changes` page returns. */
export const AVAILABILITY_CHANGES_MAX_LIMIT = 100;

export const AvailabilityChangesQuerySchema = z.object({
  /** Made on or after this UTC date. */
  from: ServiceDateSchema.optional(),
  /** Made on or before this UTC date. */
  to: ServiceDateSchema.optional(),
  actorId: z.string().min(1).optional(),
  kind: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(AVAILABILITY_CHANGES_MAX_LIMIT).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const AvailabilityChangesPageSchema = z.object({
  total: z.number().int(),
  offset: z.number().int(),
  /** Newest first. */
  items: z.array(AvailabilityChangeEntrySchema),
  /**
   * The change Undo is offered on now: the newest still in force, when it told no guest; `null`
   * when there is none. Independent of the filters, `limit` and `offset`, so a one-row page can
   * still name it. Absent from an older API, whose caller falls back to the page's `revertible`.
   */
  undoable: AvailabilityChangeSummarySchema.nullish(),
});

/** `POST …/availability/changes/:changeId/revert`: the version the client read, for the compare-and-set. */
export const RevertAvailabilityChangeBodySchema = z.object({
  expectedVersion: z.number().int().min(0),
});

export const StrandedReservationSchema = z.object({
  id: z.string(),
  startTime: z.string(),
  partySize: z.number().int(),
  reason: z.enum(["closed", "outside_service", "table_blocked"]),
  /** Who it is for; absent when the booking has no name. */
  guestName: z.string().optional(),
  /** The service date it belongs to, where a past-midnight booking's start time would mislead. */
  serviceDate: ServiceDateSchema.optional(),
});

/**
 * Most `strands_booking` issues of one refusal that carry their booking. The list is complete (one
 * issue per booking, so its length is the true count); only the first this many are named, which
 * bounds the guest data one refusal exposes and the body a client must render.
 */
export const STRANDED_ISSUE_DETAIL_MAX = 50;

export const AVAILABILITY_CONFIG_PROBLEM_CODES = [
  "version-conflict",
  "invalid-config",
  "stranded-bookings",
  "decision-required",
  "invalid-decision",
  "move-unavailable",
  "idempotency-key-reused",
  "closure-exists",
  "preview-timeout",
  "guests-notified",
  "already-reverted",
  "superseded",
  "not-revertable",
] as const;

/** RFC 9457 problem with the config API's extension members. */
export const AvailabilityConfigProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: z.enum(AVAILABILITY_CONFIG_PROBLEM_CODES),
  /** version-conflict: the latest change; `null` when none is recorded. */
  winningChange: AvailabilityChangeSummarySchema.nullable().optional(),
  /**
   * version-conflict on a config save: the version read just before `winningChange`. An Overwrite
   * sent against it is refused again if anyone saved after. Absent from an older server.
   */
  currentVersion: z.number().int().optional(),
  /**
   * version-conflict on a config save: every change between the draft's version and
   * `currentVersion` (the newest few plus the true count). Absent from an older server, which
   * names only `winningChange`.
   */
  changesSince: ConflictChangesSinceSchema.optional(),
  /** invalid-config: `validateConfig` / `validateConfigV2` issues, path-addressed into the next config. */
  issues: z
    .array(
      z.object({
        path: z.string(),
        code: z.string(),
        message: z.string(),
        /**
         * `strands_booking`: the booking, for the first `STRANDED_ISSUE_DETAIL_MAX` issues. Never
         * repeated in `message`, which an agent passes to a model.
         */
        reservation: StrandedReservationSchema.optional(),
        /** V2 conflict metadata (`exception_conflict` / `block_conflict`). */
        conflictWithId: z.string().optional(),
        exceptionIds: z.tuple([z.string(), z.string()]).optional(),
        blockIds: z.tuple([z.string(), z.string()]).optional(),
        firstConflictDate: ServiceDateSchema.optional(),
        overlapWindow: z.object({ from: z.number().int(), to: z.number().int() }).optional(),
      })
    )
    .optional(),
  /** stranded-bookings: future reservations the change would leave outside service. */
  reservations: z.array(StrandedReservationSchema).optional(),
  /** decision-required / invalid-decision: the impact groups at fault. */
  groupKeys: z.array(z.string()).optional(),
  /** move-unavailable: bookings with no open time to move to. */
  reservationIds: z.array(z.string()).optional(),
});

/** Longest range `GET …/availability/days` resolves in one call. */
export const AVAILABILITY_DAYS_MAX_RANGE = 62;

export const AvailabilityDaysQuerySchema = z.object({
  from: ServiceDateSchema,
  to: ServiceDateSchema,
});

/** One service that runs on a day: its hours, for the day's summary and the preview's focus day. */
export const DaySummaryServiceSchema = z.object({
  venueServiceId: z.string(),
  name: z.string(),
  opensAt: z.number().int(),
  lastSeatingAt: z.number().int(),
  closesAt: z.number().int(),
});

/** One calendar cell: what the day is called, its closure bands, service count and services. */
export const AvailabilityDaySummarySchema = z.object({
  serviceDate: ServiceDateSchema,
  /** The schedule name, "Special hours" or "Closed". */
  label: z.string(),
  scheduleId: z.string().nullable(),
  serviceCount: z.number().int(),
  closures: z.array(
    z.object({
      ruleId: z.string(),
      targetKind: DateRuleTargetKindSchema,
      from: z.number().int(),
      to: z.number().int(),
      /** Channels a `booking` closure pauses; absent for other targets and from an older API. */
      bookingTypes: z.array(z.enum(RULE_BOOKING_TYPES)).optional(),
      /** The service a `service` closure is for; absent for other targets and from an older API. */
      venueServiceId: z.string().optional(),
      /** The section a section closure is for; absent for other targets and from an older API. */
      sectionId: z.string().optional(),
    })
  ),
  bookingOpen: z.object({ online: z.boolean(), phone: z.boolean(), waitlist: z.boolean() }),
  guestMessage: z.string().optional(),
  /** Absent when parsing an old API's response during a deploy window. */
  services: z.array(DaySummaryServiceSchema).optional(),
});

/**
 * Date-rule rows a closure replaces in the same save (ux.md F-SER: a series edit that closes new
 * dates; ux.md F6: an edit of a one-date or range closure, which removes the saved closure and
 * names it in `replaces`). Applied to the config before the draft `rule` is added, in the preview
 * and in the closure command's one transaction; Manager only.
 */
export const ClosureAlongsideSchema = z.object({
  /** Rows to write: the ended original series, and skips or one-date edits re-pointed. */
  upsert: z.array(DateRuleSchema).default([]),
  /** Rule ids to remove (soft delete): the series the draft replaces. */
  remove: IdListSchema.default([]),
  /**
   * The series being replaced, exactly as the client read it when it built the draft. When `remove`
   * names the series, the closure command refuses with the version conflict if the stored series
   * is no longer this row (a teammate changed its message, weekdays or end date since). Optional
   * for clients from before this field: without it only the draft's other fields are compared.
   * Required when `remove` names a one-date or range closure (an edit of it): the closure is then
   * compared as a whole, and the edit is refused as invalid without it.
   */
  replaces: DateRuleSchema.optional(),
});

/** `POST …/closures/impact`: the draft date rule whose effect on bookings is asked about. */
export const ClosureImpactBodySchema = z.object({
  rule: DateRuleSchema,
  alongside: ClosureAlongsideSchema.optional(),
});

/** `closed`: the booking's time is gone; `shortened`: hours or a window changed. */
export const CLOSURE_IMPACT_KINDS = ["closed", "shortened"] as const;

/** The hosts a booking can have come from, as `resolveOriginHost` allowlists them (#7892). */
export const BOOKING_ORIGIN_HOSTS = ["eat-sheet.com", "mattbutlerengineering.com"] as const;
export const ClosureImpactKindSchema = z.enum(CLOSURE_IMPACT_KINDS);

/** The languages a guest's notices are written in; the booking widget's locale picks one at booking. */
export const GUEST_NOTICE_LOCALES = ["en-US", "es-MX", "fr-CA"] as const;
export const DEFAULT_GUEST_NOTICE_LOCALE = "en-US";
export const GuestNoticeLocaleSchema = z.enum(GUEST_NOTICE_LOCALES);
export type GuestNoticeLocale = z.infer<typeof GuestNoticeLocaleSchema>;

/** A booking's recorded locale as a notice language; anything unsupported or absent reads as en-US. */
export function resolveGuestNoticeLocale(raw: unknown): GuestNoticeLocale {
  return GuestNoticeLocaleSchema.catch(DEFAULT_GUEST_NOTICE_LOCALE).parse(raw);
}

export const ClosureImpactReservationSchema = z.object({
  id: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  partySize: z.number().int(),
  guestName: z.string().nullable(),
  /** The deposit a cancel owes the guest a refund or void on, if any; the amount is an estimate of what is still owed. */
  deposit: z.object({ amountCents: z.number().int(), currency: z.string() }).nullable(),
  /** Starts before the closure and runs into it. */
  runsIntoClosure: z.boolean(),
  /** The host the guest booked on; it picks the brand of the notice they are sent. */
  originHost: z.enum(BOOKING_ORIGIN_HOSTS).nullable().optional(),
  /** The language the guest booked in; their notice is written in it. Absent reads as en-US. */
  locale: GuestNoticeLocaleSchema.optional(),
  /**
   * Only on a `shortened` group: the start "Move to the nearest open time" would give this booking,
   * from the logic the closure command moves with. `null`: no open time, so a move is refused.
   */
  proposedStart: z.string().nullable().optional(),
});

/** Bookings on one service date that the draft affects the same way. */
export const ClosureImpactGroupSchema = z.object({
  /** `<date>:<kind>`; the closure command's decisions are keyed by it. */
  groupKey: z.string(),
  date: ServiceDateSchema,
  kind: ClosureImpactKindSchema,
  covers: z.number().int(),
  depositsHeld: z.number().int(),
  /** Sorted by start time. */
  reservations: z.array(ClosureImpactReservationSchema),
});

export const ClosureImpactSchema = z.object({
  reservations: z.number().int(),
  covers: z.number().int(),
  depositsHeld: z.number().int(),
  /** By date, then kind. Empty when no booking is affected (e.g. a booking-only closure). */
  groups: z.array(ClosureImpactGroupSchema),
  /**
   * An edit of a saved closure that gives dates back (ux.md F6 step 5): the guests it cancelled on
   * those dates whose booking has not started, whom a reopen notice can still reach. Absent when
   * none, and for anything but an edit.
   */
  givenBack: z.object({ guests: z.number().int().min(1) }).optional(),
});

/** What a Step 2 outcome tells a guest; a kept-silent booking is told nothing. */
export const CLOSURE_NOTICE_ACTIONS = ["cancel", "move", "keep_notify"] as const;

/**
 * `POST …/closures/notice-preview`: one booking's notice, rendered by the builders the notice job
 * sends with. The booking's own details are sent, so the response never names a guest it was not given.
 */
export const ClosureNoticePreviewBodySchema = z.object({
  action: z.enum(CLOSURE_NOTICE_ACTIONS),
  closureDate: ServiceDateSchema,
  /** The booking's start as the notice states it: the proposed new start, for a move. */
  startTime: z.string().datetime(),
  partySize: z.number().int().min(1),
  guestName: z.string().max(200).nullable(),
  message: z.string().max(GUEST_MESSAGE_MAX_LENGTH).nullable(),
  /** The deposit a cancel refunds. `currency` goes to `Intl.NumberFormat`, which throws on anything else. */
  refund: z
    .object({
      amountCents: z.number().int().min(0),
      currency: z.string().regex(/^[A-Za-z]{3}$/),
    })
    .nullable(),
  /** The booking's host: the notice is sent from, and links to, that host's brand. */
  originHost: z.enum(BOOKING_ORIGIN_HOSTS).nullable().optional(),
  /** The language the guest booked in; the notice is rendered in it. Absent reads as en-US. */
  locale: GuestNoticeLocaleSchema.optional(),
});

export const ClosureNoticePreviewSchema = z.object({
  email: z.object({ from: z.string(), subject: z.string(), text: z.string() }),
  sms: z.string(),
});

export type ClosureNoticePreviewBody = z.infer<typeof ClosureNoticePreviewBodySchema>;
export type ClosureNoticePreview = z.infer<typeof ClosureNoticePreviewSchema>;
export type ClosureAlongside = z.infer<typeof ClosureAlongsideSchema>;
export type ClosureImpactBody = z.infer<typeof ClosureImpactBodySchema>;
export type ClosureImpactKind = z.infer<typeof ClosureImpactKindSchema>;
export type ClosureImpactReservation = z.infer<typeof ClosureImpactReservationSchema>;
export type ClosureImpactGroup = z.infer<typeof ClosureImpactGroupSchema>;
export type ClosureImpact = z.infer<typeof ClosureImpactSchema>;
/** Soft limits the engine reports; a staff override with a reason can pass them. */
export const SOFT_LIMITS = ["after_last_seating", "pacing", "party_size"] as const;
export const SoftLimitSchema = z.enum(SOFT_LIMITS);

/** Why a booking is refused outright; no override passes these. */
export const HARD_REASONS = [
  "closed",
  "booking_closed",
  "outside_service",
  "table_blocked",
  "table_unavailable",
  "conflict",
] as const;
export const HardReasonSchema = z.enum(HARD_REASONS);

/** `POST …/availability/check`: would the booking gate take this staff (phone) booking? */
export const AvailabilityCheckBodySchema = z.object({
  start: z.iso.datetime({ offset: true }).describe("Start time (ISO 8601)"),
  end: z.iso
    .datetime({ offset: true })
    .describe("End time (ISO 8601); send the booking's real end, omit to estimate from party size")
    .optional(),
  partySize: z.number().int().min(1).describe("Number of guests"),
  channel: z.literal("phone").describe("Staff checks are phone bookings"),
  tableId: z.string().describe("Table to check; omit to ask whether any table is free").optional(),
});

/** The engine's verdict, with the human message the staff form shows. */
export const AvailabilityCheckResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ok") }),
  z.object({ kind: z.literal("soft"), limits: z.array(SoftLimitSchema), message: z.string() }),
  z.object({ kind: z.literal("hard"), reason: HardReasonSchema, message: z.string() }),
]);

// ── Day trace ───────────────────────────────────────────────────────────────

/** Largest party a day trace can be asked about (the preview's limit). */
export const TRACE_PARTY_MAX = 20;

/** `GET …/availability/trace`: one service date and the party the trace is run for. */
export const TraceDayQuerySchema = z.object({
  date: ServiceDateSchema,
  partySize: z.coerce.number().int().min(1).max(TRACE_PARTY_MAX).default(2),
});

const LayerTargetSchema = z.object({
  kind: DateRuleTargetKindSchema,
  serviceName: z.string().optional(),
  sectionId: z.string().optional(),
  bookingTypes: z.array(z.enum(RULE_BOOKING_TYPES)).optional(),
});

const LayerDetailSchema = z.object({
  scheduleName: z.string().optional(),
  regularWeek: z.literal(true).optional(),
  hours: z
    .array(z.object({ name: z.string(), opensAt: z.number(), closesAt: z.number() }))
    .optional(),
  target: LayerTargetSchema.optional(),
  window: z.object({ from: z.number(), to: z.number() }).optional(),
  skippedFrom: z
    .object({
      target: LayerTargetSchema,
      weekdays: z.array(z.number().int()).optional(),
      startsOn: z.string(),
      endsOn: z.string().optional(),
    })
    .optional(),
  tonight: z
    .union([
      z.object({ closeAt: z.number() }),
      z.object({ stop: z.object({ from: z.number(), to: z.number() }) }),
      z.object({ pacingCovers: z.number() }),
    ])
    .optional(),
});

const ResolvedDaySummarySchema = z.object({
  serviceDate: ServiceDateSchema,
  scheduleId: z.string().nullable(),
  services: z.array(
    z.object({
      scheduleServiceId: z.string().nullable(),
      venueServiceId: z.string(),
      name: z.string(),
      opensAt: z.number(),
      lastSeatingAt: z.number(),
      closesAt: z.number(),
      seating: SeatingSchema,
      bookingTypes: z.array(z.enum(RULE_BOOKING_TYPES)),
      pacing: z.object({ covers: z.number(), windowMinutes: z.number() }).optional(),
    })
  ),
  closures: AvailabilityDaySummarySchema.shape.closures,
  bookingOpen: AvailabilityDaySummarySchema.shape.bookingOpen,
  pacingCovers: z.number().optional(),
  guestMessage: z.string().optional(),
});

/** One "Why this day" layer, as `resolveDay` returns it. */
export const TraceLayerSchema = LayerDetailSchema.extend({
  kind: z.enum(["schedule", "closure", "special_hours", "skip", "tonight", "use_schedule"]),
  id: z.string(),
  label: z.string(),
  effect: z.string(),
  removalResult: ResolvedDaySummarySchema,
});

const BookingChannelSchema = z.enum(["online", "phone"]);

/** The first rule that removed a time, as a stable code plus the rule's facts (never prose). */
export const TraceReasonSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("booking_paused"), channel: BookingChannelSchema }),
  z.object({ code: z.literal("channel_not_offered"), channel: BookingChannelSchema }),
  z.object({
    code: z.literal("closure"),
    ruleId: z.string(),
    targetKind: DateRuleTargetKindSchema,
    from: z.number().int(),
    to: z.number().int(),
  }),
  z.object({ code: z.literal("nonexistent_local_time") }),
  z.object({ code: z.literal("no_suitable_table"), partySize: z.number().int() }),
  z.object({ code: z.literal("before_earliest"), earliest: z.string() }),
  z.object({ code: z.literal("after_latest_date"), latestLocalDate: z.string() }),
  z.object({ code: z.literal("no_free_table"), suitableTables: z.number().int() }),
  z.object({
    code: z.literal("party_size"),
    partySize: z.number().int(),
    maxPartySize: z.number().int(),
  }),
  z.object({
    code: z.literal("pacing"),
    scope: z.enum(["venue", "service"]),
    limit: z.number(),
    windowMinutes: z.number(),
    covers: z.number(),
    partySize: z.number().int(),
  }),
]);

export const TracedTimeSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  /** Minutes past the service day's midnight; may exceed 1440. */
  minute: z.number().int(),
  time: z.string(),
  startsAt: z.string().nullable(),
  outcome: z.enum(["bookable", "removed"]),
  reason: TraceReasonSchema.optional(),
});

export const DayTraceResultSchema = z.object({
  serviceDate: ServiceDateSchema,
  partySize: z.number().int(),
  channel: BookingChannelSchema,
  /** The day's layer stack, bottom-up, exactly as `resolveDay` explains it. */
  day: ResolvedDaySummarySchema.extend({ explanation: z.array(TraceLayerSchema) }),
  times: z.array(TracedTimeSchema),
  /** The trace is what today's rules produce; a past date was not necessarily offered so. */
  basis: z.enum(["current_rules", "current_rules_past_date"]),
});

// ── Preview ─────────────────────────────────────────────────────────────────

/** Days of per-date added/removed times a preview returns, from `focusDate`. */
export const PREVIEW_WINDOW_DAYS = 30;
/** Stranded reservations per page. */
export const PREVIEW_STRANDED_PAGE_SIZE = 50;
/** Most dates an explicit scope may list. */
export const PREVIEW_SCOPE_MAX_DATES = 366;

/** Dates the edit reaches: listed, or a range (`to` omitted means onward). */
export const PreviewScopeSchema = z.union([
  z.array(ServiceDateSchema).min(1).max(PREVIEW_SCOPE_MAX_DATES),
  z.object({ from: ServiceDateSchema, to: ServiceDateSchema.optional() }),
]);

/** Largest party the preview can be asked about. */
export const PREVIEW_PARTY_MAX = 20;
/** The party a preview assumes when none is asked for. */
export const PREVIEW_PARTY_DEFAULT = 2;

/** What the draft's times are measured against: the saved config, or the saved regular week (no date rules). */
export const PREVIEW_COMPARE_WITH = ["saved", "regularWeek"] as const;
export const PreviewCompareWithSchema = z.enum(PREVIEW_COMPARE_WITH);

export const PreviewAvailabilityBodySchema = z.object({
  /** The unsaved edit: the rows a save would send. */
  draft: z.object({
    changes: AvailabilityConfigChangesSchema,
    scopeConflicts: ScopeConflictModeSchema.default("keep"),
  }),
  scope: PreviewScopeSchema,
  /** First date of the per-date window, and the date resolved in full. */
  focusDate: ServiceDateSchema,
  /** Index of the first stranded reservation to return (a page is 50). */
  strandedOffset: z.number().int().min(0).default(0),
  /** The base the added / removed times are measured against. */
  compareWith: PreviewCompareWithSchema.default("saved"),
  /** The party whose bookable times are shown (tables that fit it). */
  partySize: z.number().int().min(1).max(PREVIEW_PARTY_MAX).default(PREVIEW_PARTY_DEFAULT),
});

/** What guests gain and lose on one date: seating minutes past the service day's midnight. */
export const PreviewDaySchema = z.object({
  serviceDate: ServiceDateSchema,
  added: z.array(z.number().int()),
  removed: z.array(z.number().int()),
});

export const PreviewResultSchema = z.object({
  /** `Venue.availabilityVersion` the preview was computed against. */
  version: z.number().int(),
  days: z.array(PreviewDaySchema),
  /** The focus date under the draft: its summary and the services that run. */
  focusDay: AvailabilityDaySummarySchema,
  /** Future bookings in scope the draft would leave unserved, by start time. */
  stranded: z.object({
    total: z.number().int(),
    offset: z.number().int(),
    items: z.array(StrandedReservationSchema),
  }),
});

/** What a client sends (defaults optional). */
export type PreviewAvailabilityBody = z.input<typeof PreviewAvailabilityBodySchema>;
/** The body once parsed (defaults applied). */
export type PreviewAvailabilityParsed = z.infer<typeof PreviewAvailabilityBodySchema>;
export type PreviewCompareWith = z.infer<typeof PreviewCompareWithSchema>;
export type PreviewResult = z.infer<typeof PreviewResultSchema>;
export type PreviewScope = z.infer<typeof PreviewScopeSchema>;

export type AvailabilityConfigChanges = z.infer<typeof AvailabilityConfigChangesSchema>;
export type ScopeConflictMode = z.infer<typeof ScopeConflictModeSchema>;
export type PutAvailabilityConfigBody = z.infer<typeof PutAvailabilityConfigBodySchema>;
export type AvailabilityConfigSource = z.infer<typeof AvailabilityConfigSourceSchema>;
export type AvailabilityConfigState = z.infer<typeof AvailabilityConfigStateSchema>;
export type AvailabilityConfigSaveResult = z.infer<typeof AvailabilityConfigSaveResultSchema>;
export type AvailabilityChangeSummary = z.infer<typeof AvailabilityChangeSummarySchema>;
export type AvailabilityChangeDetail = z.infer<typeof AvailabilityChangeDetailSchema>;
export type ConflictChangesSince = z.infer<typeof ConflictChangesSinceSchema>;
export type AvailabilityChangeOutcome = z.infer<typeof AvailabilityChangeOutcomeSchema>;
export type AvailabilityChangeEntry = z.infer<typeof AvailabilityChangeEntrySchema>;
export type AvailabilityChangesQuery = z.input<typeof AvailabilityChangesQuerySchema>;
export type AvailabilityChangesParsed = z.infer<typeof AvailabilityChangesQuerySchema>;
export type AvailabilityChangesPage = z.infer<typeof AvailabilityChangesPageSchema>;
export type RevertAvailabilityChangeBody = z.infer<typeof RevertAvailabilityChangeBodySchema>;
export type StrandedReservation = z.infer<typeof StrandedReservationSchema>;
export type AvailabilityConfigProblem = z.infer<typeof AvailabilityConfigProblemSchema>;
export type AvailabilityDaySummary = z.infer<typeof AvailabilityDaySummarySchema>;
export type DaySummaryService = z.infer<typeof DaySummaryServiceSchema>;

// ── Closure command ─────────────────────────────────────────────────────────

/**
 * What the Manager chose for one impact group (architecture.md § Closure
 * command). `move` is offered only for a `shortened` group; `keep_silent`
 * needs `acknowledged: true` (the "I understand 14 guests won't be told" box).
 */
export const ClosureDecisionSchema = z.object({
  /** The impact group's `groupKey` (`<date>:<kind>`). */
  groupKey: z.string().min(1),
  action: ClosureActionSchema,
  acknowledged: z.boolean().optional(),
  /**
   * The bookings the Manager saw in this group. When sent and the group's members have changed
   * since, the command answers `decision-required` so the choice is made again. Optional so an
   * older client (a static site deploys before the API) still saves.
   */
  reservationIds: z.array(z.string()).optional(),
});

/** `POST …/closures`: the rule, the version the client read, and one decision per impact group. */
export const CreateClosureBodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  rule: DateRuleSchema,
  alongside: ClosureAlongsideSchema.optional(),
  decisions: z.array(ClosureDecisionSchema).default([]),
  /**
   * An edit that gives dates back: tell the guests the closure cancelled on those dates that they
   * are open again, as a reopen's notice does. Ignored when the edit gives back no such guest.
   */
  tellGivenBackGuests: z.boolean().optional(),
});

/** Most closures one batch save carries (the Add special date sheet's rows). */
export const MAX_CLOSURE_BATCH = 20;

/**
 * `POST …/closures/batch`: several closures saved in one transaction (ux.md F6 "Add special
 * date"). Each item is a `POST …/closures` body without its own version; the items commit in
 * order from `expectedVersion`, and any refusal saves none of them.
 */
export const CreateClosuresBodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  items: z
    .array(
      z.object({ rule: DateRuleSchema, decisions: z.array(ClosureDecisionSchema).default([]) })
    )
    .min(1)
    .max(MAX_CLOSURE_BATCH),
});

/**
 * What the caller saw of the rule it reopens: the rule and the rows that go with it (its skips and
 * one-date edits, which have `seriesId` = the rule's id). A reopen deletes all of them.
 */
export const ReopenSeenSchema = z.object({
  rule: DateRuleSchema,
  children: z.array(DateRuleSchema),
});

/**
 * `DELETE …/closures/:ruleId`. `seen` is optional: with it, a reopen whose rule (or whose skips and
 * one-date edits) changed since the caller read it is refused as `version-conflict`; without it
 * (an older client) the reopen acts on the rule as it is now.
 *
 * `date` reopens that one date of a bounded range and keeps the range's other dates closed. It
 * needs `seen` (the split must be built from the range the caller saw) and a Manager.
 */
export const ReopenClosureBodySchema = z.object({
  tellCancelledGuests: z.boolean(),
  seen: ReopenSeenSchema.optional(),
  date: ServiceDateSchema.optional(),
});

export const ClosureOutcomeCountsSchema = z.object({
  cancel: z.number().int(),
  move: z.number().int(),
  keep_notify: z.number().int(),
  keep_silent: z.number().int(),
});

export const ClosureResultSchema = z.object({
  ruleId: z.string(),
  /** `Venue.availabilityVersion` after the save. */
  version: z.number().int(),
  changeId: z.string(),
  outcomes: ClosureOutcomeCountsSchema,
  /**
   * Guests an edit's reopen notice was requested for on the dates it gave back. Absent when the
   * edit gave back none, told none, and from an older API.
   */
  givenBackNotified: z.number().int().min(1).optional(),
});

export const ClosuresResultSchema = z.object({
  /** `Venue.availabilityVersion` after the last item. */
  version: z.number().int(),
  /** One result per item, in the order sent. */
  results: z.array(ClosureResultSchema),
});

/** A closure that closes some of the dates in question: what names it, and which dates. */
export const ClosedByRuleSchema = z.object({
  ruleId: z.string(),
  targetKind: DateRuleTargetKindSchema,
  venueServiceId: z.string().nullish(),
  bookingTypes: z.array(z.enum(RULE_BOOKING_TYPES)).nullish(),
  startsOn: ServiceDateSchema,
  endsOn: ServiceDateSchema.nullish(),
  repeat: RepeatSchema.nullish(),
  window: WindowSchema.nullish(),
  /** The dates in question it closes, in order: not all of its own. */
  dates: z.array(ServiceDateSchema),
});

/** Other closures over a set of dates (`@mbe/availability`'s `closure-overlap.ts`). */
export const ClosureOverlapSchema = z.object({
  /** Every date in question stays shut, so nothing the reopen names comes back to guests. */
  everyDate: z.boolean(),
  by: z.array(ClosedByRuleSchema),
});

export const ReopenResultSchema = z.object({
  version: z.number().int(),
  changeId: z.string(),
  /**
   * Guests a reopen notice was requested for: cancelled guests whose booking had not started,
   * `0` when none were asked. Absent from an older API (and from ending Tonight); read it as
   * `notified ?? null`.
   */
  notified: z.number().int().nonnegative().nullable().optional(),
  /**
   * Other closures that still close the reopened rule's dates, as stored when it committed. Absent
   * from an older API and from ending Tonight.
   */
  stillClosed: ClosureOverlapSchema.optional(),
});

/**
 * What became of the reservations one closure (or Tonight close-early) touched,
 * keyed by the date rule that made it. Rows exist even after the rule is gone
 * (a reopened closure, an ended Tonight change), so refunds can still be retried.
 */
export const RefundFailureSchema = z.object({
  outcomeId: z.string(),
  /** The guest's name as booked; no email or phone travels here. */
  guestName: z.string().nullable(),
  /** The deposit being refunded, in integer minor units; null when no deposit is on file. */
  amountCents: z.number().int().nullable(),
  currency: z.string().nullable(),
});

export const ClosureSummarySchema = z.object({
  ruleId: z.string(),
  /** Outcomes the closure produced. */
  total: z.number().int(),
  /** Bookings the closure cancelled (the guests a reopen notice would go to). */
  cancelled: z.number().int(),
  /**
   * Of those, the guests a reopen notice can still reach: their booking has not started.
   * Absent from an older API; read it as `upcomingCancelled ?? cancelled`.
   */
  upcomingCancelled: z.number().int().nonnegative().nullable().optional(),
  /** Guests with a confirmed email or SMS delivery. */
  sent: z.number().int(),
  /** Guests who rebooked after the cancel. */
  rebooked: z.number().int(),
  /** Told but with no confirmed delivery and no rebooking: the call list. */
  unreachable: z.number().int(),
  /** Deposit refunds the refund job gave up on. */
  refundFailed: z.number().int(),
  /** The failed refunds, named, for "Refund failed: Rivera ($40)". */
  refundFailures: z.array(RefundFailureSchema),
  /** Deposit refunds not yet settled (also retried: the enqueue itself may have been lost). */
  refundPending: z.number().int(),
});

export const ClosureSummariesSchema = z.array(ClosureSummarySchema);

export const RetryRefundsResultSchema = z.object({ enqueued: z.number().int() });

export const CallListEntrySchema = z.object({
  outcomeId: z.string(),
  reservationId: z.string(),
  guestName: z.string().nullable(),
  partySize: z.number().int(),
  /** ISO instant of the reservation's start. */
  startTime: z.string(),
  guestPhone: z.string().nullable(),
});

// ── Tonight ─────────────────────────────────────────────────────────────────

const TonightIdSchema = z.string().min(1);

/**
 * One Tonight change a Host or Manager makes (ux.md F7). The server turns it
 * into a `tonight` date rule for the current service day: pause online is a
 * whole-day stop on the online channel, a table block is a stop on `tableIds`
 * (to the end of tonight when `to` is omitted).
 */
export const TonightChangeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("pause_online"),
    from: MinuteSchema.optional(),
    to: MinuteSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("close_early"),
    closeAt: MinuteSchema,
    /** Close one service early; omitted closes every service. */
    venueServiceId: TonightIdSchema.optional(),
  }),
  z.strictObject({ type: z.literal("stop_window"), from: MinuteSchema, to: MinuteSchema }),
  z.strictObject({
    type: z.literal("block_tables"),
    tableIds: z.array(TonightIdSchema).min(1),
    from: MinuteSchema.optional(),
    to: MinuteSchema.optional(),
  }),
  z.strictObject({ type: z.literal("pacing"), covers: z.number().int().min(1) }),
]);

/**
 * `POST …/tonight`. `ruleId` is chosen by the client and doubles as the
 * idempotency handle: sending the same id again replays the first result.
 * `decisions` answer a close-early's affected groups, as for a closure.
 */
export const SetTonightBodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  ruleId: TonightIdSchema,
  change: TonightChangeSchema,
  guestMessage: z.string().max(GUEST_MESSAGE_MAX_LENGTH).optional(),
  staffNote: z.string().max(500).optional(),
  decisions: z.array(ClosureDecisionSchema).default([]),
});

export const TonightResultSchema = ClosureResultSchema.extend({
  /** The service day the change applies to. */
  serviceDate: ServiceDateSchema,
  /** When it ends: the service day's boundary, as an ISO instant. */
  expiresAt: z.string(),
});

export type TonightChange = z.infer<typeof TonightChangeSchema>;
export type SetTonightBody = z.infer<typeof SetTonightBodySchema>;
export type TonightResult = z.infer<typeof TonightResultSchema>;

export type ClosureDecision = z.infer<typeof ClosureDecisionSchema>;
export type CreateClosureBody = z.infer<typeof CreateClosureBodySchema>;
export type ReopenClosureBody = z.infer<typeof ReopenClosureBodySchema>;
export type ReopenSeen = z.infer<typeof ReopenSeenSchema>;
export type ClosureResult = z.infer<typeof ClosureResultSchema>;
export type CreateClosuresBody = z.infer<typeof CreateClosuresBodySchema>;
export type ClosuresResult = z.infer<typeof ClosuresResultSchema>;
export type ClosedByRule = z.infer<typeof ClosedByRuleSchema>;
export type ClosureOverlap = z.infer<typeof ClosureOverlapSchema>;
export type ReopenResult = z.infer<typeof ReopenResultSchema>;
export type RefundFailure = z.infer<typeof RefundFailureSchema>;
export type ClosureSummary = z.infer<typeof ClosureSummarySchema>;
export type RetryRefundsResult = z.infer<typeof RetryRefundsResultSchema>;
export type ClosureCallListEntry = z.infer<typeof CallListEntrySchema>;
export type AvailabilityCheckBody = z.infer<typeof AvailabilityCheckBodySchema>;
export type TraceReason = z.infer<typeof TraceReasonSchema>;
export type TracedTime = z.infer<typeof TracedTimeSchema>;
export type DayTraceResult = z.infer<typeof DayTraceResultSchema>;
export type AvailabilityCheckResult = z.infer<typeof AvailabilityCheckResultSchema>;
