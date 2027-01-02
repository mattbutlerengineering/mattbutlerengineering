/**
 * Zod schemas for reservations-service request bodies and querystrings —
 * the single source of truth for request validation.
 *
 * These mirror the shapes the routes previously hand-wrote as inline Fastify
 * JSON Schema. Route files derive Fastify-compatible JSON Schema from these via
 * `toRequestJsonSchema`, so the enum lists, formats and constraints live in one
 * place instead of being pasted (and drifting) across `routes/*.ts`.
 *
 * Wire-fidelity notes (verified against Fastify 5's AJV, `strict: false`):
 * - `z.iso.date()` / `z.iso.datetime({ offset: true })` / `z.email()` accept
 *   and reject exactly what the old `format: "date" | "date-time" | "email"`
 *   schemas did.
 * - `.nullable()` derives to `anyOf: [T, { type: "null" }]`. For numbers and
 *   arrays `toRequestJsonSchema` rewrites it as `type: [T, "null"]`, because
 *   AJV's coercion would otherwise turn a `null` into `0` or `[""]` (#15769).
 * - Querystring params keep their previous `type: "string"` (routes coerce),
 *   so no behavioural change.
 */
import { experiencesSchema } from "../golden-hour.js";
import { z } from "zod";

import {
  OccasionSchema,
  SeatingPreferenceSchema,
  ReservationStatusSchema,
  ReservationSourceSchema,
  PublicReservationSourceSchema,
} from "./reservation.js";
import { TableStatusSchema, TableShapeMetadataSchema, TableFeaturesSchema } from "./floor-plan.js";
import { FloorMaterialSchema } from "./floor-plan-section.js";
import {
  BookingExperiencesSchema,
  DepositTypeSchema,
  MemberLeadDaysSchema,
  MemberWeeklyBookingCapSchema,
  PostVisitDelayHoursSchema,
  OwnerNotificationEmailSchema,
  RemedyPolicySchema,
  VenueGroupSettingsWriteSchema,
  VenueProfileSchema,
  VenueThemeSchema,
} from "./venue.js";
import { ServiceDateSchema } from "./availability-config.js";
import { SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH } from "./slot-alert.js";

/** Arbitrary JSON object payload (derives to a bare `{ type: "object" }`). */
const JsonObjectSchema = z.record(z.string(), z.unknown());

/**
 * `Venue.settings` stays free-form JSON — every operational key an operator
 * or a future feature puts there keeps passing — but the one key with a
 * published contract, `profile` (#7250), is validated at the HTTP boundary so
 * a bad venue type, a non-http(s) website or an over-length description is a
 * 400 rather than a silently-stored value. `looseObject` is what keeps the
 * rest of the blob through the parse.
 */
export const TONIGHT_NOTE_MAX_LENGTH = 200;

/** Upper bound on deposit amount in minor units (safely within Postgres INT4). */
export const MAX_DEPOSIT_AMOUNT_CENTS = 100_000_000;

const BookingLengthSchema = z.number().int().min(15).max(480);

const VenueSettingsBodySchema = z.looseObject({
  defaultReservationDuration: BookingLengthSchema.optional(),
  goldenHourExperiences: experiencesSchema.optional(),
  profile: VenueProfileSchema.optional(),
  theme: VenueThemeSchema.optional(),
  remedyPolicy: RemedyPolicySchema.optional(),
  autoWinBackEnabled: z.boolean().optional(),
  guestBotEnabled: z.boolean().optional(),
  confirmationEmailEnabled: z.boolean().optional(),
  reminderEmailEnabled: z.boolean().optional(),
  postVisitEmailEnabled: z.boolean().optional(),
  postVisitDelayHours: PostVisitDelayHoursSchema.optional(),
  memberLeadDays: MemberLeadDaysSchema.optional(),
  memberWeeklyBookingCap: MemberWeeklyBookingCapSchema.optional(),
  ownerNotificationEmail: OwnerNotificationEmailSchema.optional(),
  experiences: BookingExperiencesSchema.optional(),
  tonightNote: z
    .string()
    .max(
      TONIGHT_NOTE_MAX_LENGTH,
      `Tonight note must be at most ${TONIGHT_NOTE_MAX_LENGTH} characters`
    )
    .optional(),
});

const VenueSettingsPatchBodySchema = z.looseObject({
  defaultReservationDuration: BookingLengthSchema.nullable().optional(),
  goldenHourExperiences: experiencesSchema.nullable().optional(),
  profile: VenueProfileSchema.nullable().optional(),
  theme: VenueThemeSchema.nullable().optional(),
  remedyPolicy: RemedyPolicySchema.nullable().optional(),
  autoWinBackEnabled: z.boolean().nullable().optional(),
  guestBotEnabled: z.boolean().nullable().optional(),
  confirmationEmailEnabled: z.boolean().nullable().optional(),
  reminderEmailEnabled: z.boolean().nullable().optional(),
  postVisitEmailEnabled: z.boolean().nullable().optional(),
  postVisitDelayHours: PostVisitDelayHoursSchema.nullable().optional(),
  memberLeadDays: MemberLeadDaysSchema.nullable().optional(),
  memberWeeklyBookingCap: MemberWeeklyBookingCapSchema.nullable().optional(),
  ownerNotificationEmail: OwnerNotificationEmailSchema.nullable().optional(),
  experiences: BookingExperiencesSchema.nullable().optional(),
  tonightNote: z
    .string()
    .max(
      TONIGHT_NOTE_MAX_LENGTH,
      `Tonight note must be at most ${TONIGHT_NOTE_MAX_LENGTH} characters`
    )
    .nullable()
    .optional(),
});

// ── Reservations (routes/reservations.ts) ─────────────────────
export const ListReservationsQuerySchema = z.object({
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of reservations per page (max 100)"),
  date: z.iso.date().describe("Filter by reservation date (YYYY-MM-DD)").optional(),
  status: ReservationStatusSchema.describe("Filter by reservation status").optional(),
  tableId: z.string().describe("Filter by table ID").optional(),
  venueId: z.string().describe("Filter by venue ID").optional(),
  guestId: z.string().describe("Filter by guest ID").optional(),
  guestName: z.string().min(1).describe("Filter by part of the guest name").optional(),
});

export const ListMyReservationsQuerySchema = z.object({
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of reservations per page (max 100)"),
});

export const WalkInBodySchema = z
  .object({
    partySize: z.number().int().min(1).describe("Number of guests"),
    tableId: z.string().describe("ID of the table to seat guests at"),
    combinationId: z
      .string()
      .min(1)
      .describe("Seat the party on every table of this joinable combination instead")
      .optional(),
    venueId: z.string().describe("ID of the venue"),
    guestId: z
      .string()
      .min(1)
      .describe("ID of an existing guest at this venue to link the walk-in to")
      .optional(),
    guestName: z.string().describe("Guest name (defaults to 'Walk-in')").optional(),
    waitlistEntryId: z
      .string()
      .min(1)
      .describe("Waitlist entry this walk-in seats; marked seated in the same transaction")
      .optional(),
    durationMinutes: z
      .number()
      .int()
      .min(1)
      .describe(
        "Expected duration in minutes (defaults to the turn time of the service, else the venue's)"
      )
      .optional(),
    occasion: OccasionSchema.describe("Occasion for the reservation").optional(),
    seatingPreference: SeatingPreferenceSchema.describe("Guest seating preference").optional(),
  })
  .describe("Walk-in reservation payload");

/**
 * A staff override of a soft availability limit (after last seating, pacing,
 * party size). Closures are never overridable. A blank reason does not override.
 */
export const StaffOverrideSchema = z
  .object({ reason: z.string().describe("Why the limit is being overridden") })
  .describe("Override a soft availability limit");

export const CreateReservationBodySchema = z
  .object({
    date: z.iso.date().describe("Reservation date (YYYY-MM-DD)"),
    startTime: z.iso.datetime({ offset: true }).describe("Start time (ISO 8601)"),
    endTime: z.iso.datetime({ offset: true }).describe("End time (ISO 8601)"),
    partySize: z.number().int().min(1).describe("Number of guests"),
    tableId: z.string().describe("ID of the table to reserve"),
    combinationId: z
      .string()
      .min(1)
      .describe("Optional joinable table combination ID (#10483)")
      .optional(),
    notes: z.string().describe("Special requests or notes").optional(),
    guestName: z.string().describe("Guest name (for unauthenticated reservations)").optional(),
    guestEmail: z.email().describe("Guest email (for unauthenticated reservations)").optional(),
    guestPhone: z.string().describe("Guest phone number").optional(),
    guestId: z
      .string()
      .min(1)
      .describe("ID of an existing guest at this venue to link the reservation to")
      .optional(),
    venueId: z.string().describe("ID of the venue for this reservation").optional(),
    source: ReservationSourceSchema.describe("Booking channel attribution").optional(),
    occasion: OccasionSchema.describe("Occasion for the reservation").optional(),
    seatingPreference: SeatingPreferenceSchema.describe("Guest seating preference").optional(),
    override: StaffOverrideSchema.optional(),
  })
  .describe("Reservation creation payload");

export const UpdateReservationBodySchema = z
  .object({
    date: z.iso.date().describe("New reservation date").optional(),
    startTime: z.iso.datetime({ offset: true }).describe("New start time").optional(),
    endTime: z.iso.datetime({ offset: true }).describe("New end time").optional(),
    partySize: z.number().int().min(1).describe("New party size").optional(),
    tableId: z.string().describe("New table ID").optional(),
    combinationId: z
      .string()
      .min(1)
      .nullable()
      .describe("Optional joinable table combination ID (#10483), or null to clear")
      .optional(),
    status: ReservationStatusSchema.describe("New status").optional(),
    despiteSeating: z
      .boolean()
      .describe("Mark NO_SHOW though the party is on record as seated")
      .optional(),
    notes: z.string().describe("Updated notes").optional(),
    cancellationReason: z
      .string()
      .describe("Reason for cancellation (used when status is CANCELLED)")
      .optional(),
    cancellationNote: z
      .string()
      .describe("Additional cancellation notes (used when status is CANCELLED)")
      .optional(),
    occasion: OccasionSchema.describe("Occasion for the reservation").optional(),
    seatingPreference: SeatingPreferenceSchema.describe("Guest seating preference").optional(),
    override: StaffOverrideSchema.optional(),
  })
  .describe("Fields to update");

// ── Availability (routes/availability.ts) ─────────────────────
/** Staff changing a booking: it must not take times or tables from itself (#14525). */
const excludeReservationId = z
  .string()
  .min(1)
  .max(64)
  .describe("Reservation being changed; its own booking is left out")
  .optional();

export const AvailabilityQuerySchema = z.object({
  date: z.iso.date().describe("Date in YYYY-MM-DD format"),
  partySize: z.string().describe("Number of guests"),
  duration: z.string().describe("Optional duration override in minutes").optional(),
  excludeReservationId,
});

export const AvailabilityDatesQuerySchema = z.object({
  startDate: z.iso.date().describe("Start date in YYYY-MM-DD format"),
  endDate: z.iso.date().describe("End date in YYYY-MM-DD format"),
  partySize: z.string().describe("Number of guests"),
  excludeReservationId,
});

// ── Briefing (routes/briefing.ts) ─────────────────────────────
export const BriefingQuerySchema = z.object({
  date: z.iso.date().describe("Date for the briefing (YYYY-MM-DD)"),
  venueId: z.string().describe("Venue ID to scope the briefing to"),
});

// ── Events (routes/events.ts) ─────────────────────────────────
export const EventsStreamQuerySchema = z.object({
  venueId: z.string().describe("Filter events to a specific venue").optional(),
});

/** Host Stand presence heartbeat. Omitted focus/action mean "viewing, looking at nothing". */
export const PresenceHeartbeatBodySchema = z.object({
  venueId: z.string().min(1),
  focus: z
    .object({
      kind: z.enum(["table", "waitlist-entry", "reservation"]),
      id: z.string().min(1).max(64),
    })
    .nullable()
    .optional(),
  action: z.enum(["viewing", "seating"]).optional(),
});

export const TestEventBodySchema = z.object({
  type: z.string(),
  venueId: z.string(),
  data: JsonObjectSchema,
});

// ── Floor plans (routes/floor-plans.ts) ───────────────────────
export const ListFloorPlansQuerySchema = z.object({
  venueId: z.string().optional(),
  page: z.string().default("1"),
  limit: z.string().default("10"),
});

/**
 * Write-side check for `layoutJson`. Only `floorMaterial` is validated: saved plans may
 * predate `FloorPlanLayoutSchema` (e.g. `{}`), so the rest stays open and passes through.
 */
const FloorPlanLayoutWriteSchema = z.looseObject({
  floorMaterial: FloorMaterialSchema.nullish(),
});

export const CreateFloorPlanBodySchema = z.object({
  venueId: z.string(),
  name: z.string(),
  isActive: z.boolean().optional(),
  layoutJson: FloorPlanLayoutWriteSchema,
});

export const UpdateFloorPlanBodySchema = z.object({
  name: z.string().optional(),
  isActive: z.boolean().optional(),
  layoutJson: FloorPlanLayoutWriteSchema.optional(),
});

export const UpdateTablePositionsBodySchema = z.object({
  floorPlanId: z.string(),
  positions: z.array(
    z.object({
      tableId: z.string(),
      shapeMetadata: TableShapeMetadataSchema,
    })
  ),
});

export const AssignTableBodySchema = z.object({
  floorPlanId: z.string(),
  shapeMetadata: TableShapeMetadataSchema.optional(),
});

// ── Guests (routes/guests.ts) ─────────────────────────────────
export const ListGuestsQuerySchema = z.object({
  venueId: z.string().describe("Venue ID to list guests for"),
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of guests per page (max 100)"),
});

export const SearchGuestsQuerySchema = z.object({
  venueId: z.string().describe("Venue ID to search within"),
  query: z.string().describe("Search term (matches name, email, or phone)").optional(),
  tags: z.string().describe("Comma-separated tags to filter by").optional(),
  hasNotVisitedInDays: z
    .string()
    .describe("Filter guests who haven't visited in X days")
    .optional(),
});

export const GuestSegmentsQuerySchema = z.object({
  venueId: z.string().describe("Venue ID to get segments for"),
});

export const ExportGuestsQuerySchema = z.object({
  venueId: z.string().describe("Venue ID to export guests for"),
  format: z.enum(["csv"]).default("csv").describe("Export format"),
  segment: z.enum(["all", "vip", "repeat", "new"]).default("all").describe("Guest segment"),
  marketingOnly: z
    .enum(["true", "false"])
    .default("false")
    .describe("true omits guests who may not receive marketing"),
});

export const CreateGuestBodySchema = z.object({
  venueId: z.string().describe("Venue ID"),
  email: z.email().describe("Guest email").optional(),
  phone: z.string().describe("Guest phone").optional(),
  name: z.string().describe("Guest name"),
  notes: z.string().describe("Internal notes").optional(),
  tags: z.array(z.string()).describe("Tags for categorization").optional(),
  dietaryRestrictions: z
    .array(z.string())
    .describe("Dietary restrictions (e.g. gluten-free, vegan, nut-allergy)")
    .optional(),
});

export const FindOrCreateGuestBodySchema = z.object({
  venueId: z.string().describe("Venue ID"),
  email: z.email().describe("Guest email (used for matching)").optional(),
  phone: z.string().describe("Guest phone (used for matching if email not found)").optional(),
  name: z.string().describe("Guest name"),
  notes: z
    .string()
    .describe(
      "Internal notes, stored when the guest is created (never overwrites an existing guest)"
    )
    .optional(),
  dietaryRestrictions: z
    .array(z.string())
    .describe("Dietary restrictions to merge with existing guest profile")
    .optional(),
});

export const UpdateGuestBodySchema = z.object({
  email: z.email().nullable().optional(),
  phone: z.string().nullable().optional(),
  name: z.string().optional(),
  notes: z.string().nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
  dietaryRestrictions: z
    .array(z.string())
    .nullable()
    .describe("Dietary restrictions (replaces existing list)")
    .optional(),
});

export const AddGuestNoteBodySchema = z.object({
  text: z.string().min(1).describe("Note text"),
});

export const MembersQuerySchema = z.object({
  venueId: z.string().describe("Venue ID"),
});

export const LapsingGuestsQuerySchema = z.object({
  venueId: z.string().describe("Venue ID to scan"),
});

// ── Holds (routes/holds.ts) ───────────────────────────────────
export const CreateHoldBodySchema = z.object({
  venueId: z.string().describe("Venue ID"),
  date: z.iso.date().describe("Reservation date (YYYY-MM-DD)"),
  time: z.iso.datetime({ offset: true }).describe("Start time in ISO 8601 format"),
  // Must track the same venue-configurable ceiling as the sibling PublicHoldBodySchema
  // (#10510, booking-rules.ts LIMITS.largestParty, up to 100): a lower cap here 400s a staff
  // dashboard or API caller creating a hold for a party size the venue itself allows.
  partySize: z.number().int().min(1).max(100).describe("Number of guests"),
  tableId: z
    .string()
    .describe("Optional specific table to hold. If not provided, best available table is assigned.")
    .optional(),
  combinationId: z
    .string()
    .min(1)
    .describe("Optional joinable table combination ID to hold (#10483).")
    .optional(),
  holdDurationMinutes: z
    .number()
    .int()
    .min(1)
    .max(60)
    .describe("Override hold duration in minutes. Defaults to venue setting or 10 minutes.")
    .optional(),
});

export const ConfirmHoldBodySchema = z.object({
  guestName: z.string().describe("Guest name").optional(),
  guestEmail: z.email().describe("Guest email").optional(),
  guestPhone: z.string().describe("Guest phone number").optional(),
  guestId: z.string().min(1).describe("ID of existing guest record").optional(),
  notes: z.string().describe("Special requests or notes").optional(),
  occasion: OccasionSchema.describe("Occasion for the reservation").optional(),
  seatingPreference: SeatingPreferenceSchema.describe("Guest seating preference").optional(),
});

/** ISO 4217 alphabetic code, e.g. "USD" / "cad" (case-insensitive; stored as given). */
const ISO_CURRENCY_PATTERN = /^[A-Za-z]{3}$/;

// ── Deposits (routes/deposits.ts) ─────────────────────────────
export const CreateDepositBodySchema = z.object({
  reservationId: z.string().describe("ID of the reservation"),
  amountCents: z.number().int().min(1).describe("Deposit amount in cents"),
  currency: z
    .string()
    .optional()
    .describe("ISO currency code; must match the venue's currency, which is used when omitted"),
});

// ── Tables (routes/tables.ts) ─────────────────────────────────
export const ListTablesQuerySchema = z.object({
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of tables per page (max 100)"),
  activeOnly: z.enum(["true", "false"]).default("false").describe("Filter to only active tables"),
  venueId: z.string().describe("Filter by venue ID").optional(),
});

// Declares every field tableService.create consumes (#7321) — useAddTable
// sends floorPlanId + shapeMetadata today, and they passed only because
// toRequestJsonSchema strips additionalProperties. Mirrors CreateTableRequest;
// create-table-request.test.ts pins the two together.
export const CreateTableBodySchema = z
  .object({
    name: z.string().describe("Unique table name (e.g., 'Table 1', 'Patio A')"),
    tableNumber: z.string().describe("Display table number").optional(),
    capacity: z.number().int().min(1).describe("Maximum number of guests the table can seat"),
    minCovers: z.number().int().min(1).describe("Minimum covers to seat (default 1)").optional(),
    maxCovers: z.number().int().min(1).describe("Maximum covers to seat").optional(),
    location: z.string().describe("Location description (e.g., 'Main Floor', 'Patio')").optional(),
    priority: z.number().int().min(0).describe("Seating priority (0 = highest)").optional(),
    venueId: z.string().describe("ID of the venue this table belongs to").optional(),
    floorPlanId: z.string().describe("Floor plan to place the table on").optional(),
    shapeMetadata: TableShapeMetadataSchema.describe("Canvas shape and position").optional(),
    features: TableFeaturesSchema.describe("Seat tags (window, booth, ...)").optional(),
    upgradeFeeCents: z
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .nullable()
      .describe("Optional seat-selection upgrade fee in cents, or null for free")
      .optional(),
    minimumSpendCents: z
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .nullable()
      .describe("Optional minimum-spend guarantee in cents, or null for none")
      .optional(),
  })
  .describe("Table creation payload");

// Declares every field tableService.update persists (#7319) — before, the
// undeclared ones passed only because toRequestJsonSchema strips
// additionalProperties, so tightening request validation would have silently
// dropped them. Mirrors UpdateTableRequest; a type-level test pins the two
// together (update-table-request.test.ts).
export const UpdateTableBodySchema = z
  .object({
    name: z.string().describe("New table name").optional(),
    tableNumber: z.string().describe("New display table number").optional(),
    capacity: z.number().int().min(1).describe("New capacity").optional(),
    minCovers: z.number().int().min(1).describe("Minimum covers to seat").optional(),
    maxCovers: z.number().int().min(1).describe("Maximum covers to seat").optional(),
    location: z.string().describe("New location description").optional(),
    isActive: z
      .boolean()
      .describe("Whether the table is active and available for reservations")
      .optional(),
    priority: z.number().int().min(0).describe("Seating priority (0 = highest)").optional(),
    floorPlanId: z
      .string()
      .nullable()
      .describe("Floor plan to assign, or null to unassign")
      .optional(),
    sectionId: z
      .string()
      .nullable()
      .describe("Floor-plan section to put the table in, or null for no section")
      .optional(),
    shapeMetadata: TableShapeMetadataSchema.nullable()
      .describe("Canvas shape/position, or null to clear")
      .optional(),
    features: TableFeaturesSchema.describe("Seat tags; replaces the current set").optional(),
    upgradeFeeCents: z
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .nullable()
      .describe("Optional seat-selection upgrade fee in cents, or null to clear")
      .optional(),
    minimumSpendCents: z
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .nullable()
      .describe("Optional minimum-spend guarantee in cents, or null to clear")
      .optional(),
  })
  .describe("Fields to update");

export const UpdateTableStatusBodySchema = z
  .object({
    status: TableStatusSchema.describe("New table status"),
    reservationId: z.string().min(1).optional(),
    stepBack: z
      .boolean()
      .describe("Take the latest change back: status is the one it was before")
      .optional(),
  })
  .describe("Table status update payload");

// ── Venues (routes/venues.ts) ─────────────────────────────────
export const ListVenueGroupsQuerySchema = z.object({
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of groups per page (max 100)"),
});

export const CreateVenueGroupBodySchema = z
  .object({
    name: z.string().describe("Venue group name"),
    slug: z.string().describe("URL-friendly identifier (must be unique)"),
    settings: VenueGroupSettingsWriteSchema.describe(
      "Shared settings for all venues in the group"
    ).optional(),
  })
  .describe("Venue group creation payload");

export const UpdateVenueGroupBodySchema = z
  .object({
    name: z.string().optional(),
    slug: z.string().optional(),
    settings: VenueGroupSettingsWriteSchema.optional(),
  })
  .describe("Fields to update");

export const ListVenuesQuerySchema = z.object({
  page: z.string().default("1").describe("Page number (1-indexed)"),
  limit: z.string().default("10").describe("Number of venues per page (max 100)"),
  venueGroupId: z.string().describe("Filter venues by venue group ID").optional(),
});

export const CreateVenueBodySchema = z
  .object({
    venueGroupId: z.string().describe("ID of the venue group this venue belongs to").optional(),
    name: z.string().describe("Venue name"),
    slug: z.string().describe("URL-friendly identifier for public booking URLs (must be unique)"),
    ianaTimezone: z.string().describe("IANA timezone identifier (e.g., 'America/Los_Angeles')"),
    currencyCode: z
      .string()
      .regex(ISO_CURRENCY_PATTERN, "Must be a 3-letter ISO 4217 currency code")
      .default("USD")
      .describe("ISO 4217 currency code"),
    operatingHours: JsonObjectSchema.describe("Weekly operating schedule").optional(),
    settings: VenueSettingsBodySchema.describe("Venue-specific settings").optional(),
  })
  .describe("Venue creation payload");

export const UpdateVenueBodySchema = z
  .object({
    venueGroupId: z.string().nullable().optional(),
    name: z.string().optional(),
    slug: z.string().optional(),
    ianaTimezone: z.string().optional(),
    currencyCode: z
      .string()
      .regex(ISO_CURRENCY_PATTERN, "Must be a 3-letter ISO 4217 currency code")
      .optional(),
    operatingHours: JsonObjectSchema.nullable().optional(),
    settings: VenueSettingsBodySchema.nullable().optional(),
    settingsPatch: VenueSettingsPatchBodySchema.optional(),
    guestTableChoice: z.boolean().optional(),
    autoWinBackEnabled: z.boolean().optional(),
    guestBotEnabled: z.boolean().optional(),
    depositEnabled: z.boolean().optional(),
    depositType: DepositTypeSchema.nullable().optional(),
    depositAmountCents: z.number().int().min(0).max(MAX_DEPOSIT_AMOUNT_CENTS).nullable().optional(),
    freeCancellationHours: z.number().int().min(0).max(168).nullable().optional(),
    lateCancellationFeePercent: z.number().int().min(0).max(100).nullable().optional(),
    noShowFeePercent: z.number().int().min(0).max(100).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.settings !== undefined && data.settingsPatch !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["settingsPatch"],
        message: "Provide either settings or settingsPatch, not both",
      });
    }
    if (data.depositEnabled === true && data.depositType === null) {
      ctx.addIssue({
        code: "custom",
        path: ["depositType"],
        message: "Deposit type is required when deposits are enabled",
      });
    }
    if (
      data.depositEnabled === true &&
      data.depositAmountCents !== undefined &&
      (data.depositAmountCents === null || data.depositAmountCents < 100)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["depositAmountCents"],
        message: "Deposit amount must be at least 100 cents when deposits are enabled",
      });
    }
  })
  .describe("Fields to update");

// ── Waitlist (routes/waitlist.ts) ─────────────────────────────
export const CreateWaitlistBodySchema = z.object({
  venueId: z.string(),
  partySize: z.number().int().min(1),
  guestName: z.string().regex(/\S/),
  guestPhone: z.string(),
  guestEmail: z.email().max(SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH).optional(),
  avgTurnTimeMinutes: z.number().int().min(1).optional(),
});

export const ListWaitlistQuerySchema = z.object({
  venueId: z.string(),
});

/** Upper bound for the acceptable preferred-time window sent on public availability searches (#13119). */
export const PUBLIC_AVAILABILITY_MAX_WINDOW_MINUTES = 240;

// ── Public booking widget (routes/public-*.ts) ────────────────
export const PublicAvailabilityQuerySchema = z.object({
  experienceId: z.string().min(1).max(64).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partySize: z.string(),
  /** The venue-local wall-clock time the guest prefers (HH:mm). Only the lost-demand ledger reads it. */
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  /**
   * Symmetric acceptable window around `time` in minutes (0–240, venue-local).
   * Never filters returned fallback times; distinguishes exact misses with an
   * acceptable alternative inside the window from complete misses (#13119).
   */
  windowMinutes: z
    .string()
    .regex(/^(?:0|[1-9]\d?|1\d{2}|2[0-3]\d|240)$/)
    .optional(),
  /** Preferred guest-selectable section on the active floor plan (#10485). */
  sectionId: z.string().min(1).optional(),
});

/** Query string for `GET /public/v1/venues/:slug/overflow-availability` (#13701). */
export const PublicOverflowAvailabilityQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partySize: z.string(),
  /** Primary venue-local preferred time (HH:mm). */
  preferredTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

/** Guest table map (#12503): `time` is the slot's ISO start, exactly as the availability route lists it. */
export const PublicTableMapQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/),
  partySize: z.string(),
});

export const PublicAvailabilityDatesQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const PublicGuestRecognitionQuerySchema = z.object({
  email: z.email(),
});

export const PublicHoldBodySchema = z.object({
  experienceId: z.string().min(1).max(64).optional(),
  acceptedDeparture: z.string().min(1).optional(),
  date: ServiceDateSchema,
  startTime: z.string().min(1),
  // Optional because the hold's end is always derived server-side from the
  // venue's turn-time rules (`estimateDuration`); the public create handler has
  // never read this field. Requiring it only forced callers to invent a value
  // (#4487, when the booking widget migrated onto this route).
  endTime: z.string().min(1).optional(),
  // The booking widget trusts the venue's own configured ceiling (Booking
  // Rules' "largest party online", up to 100 — see booking-rules.ts
  // LIMITS.largestParty) to decide whether a size is online-bookable, so this
  // cap must match that ceiling rather than an unrelated, smaller constant
  // (#4979 left the two disagreeing: any venue configured above 20 could
  // select a size the widget treats as bookable but this route still 400s).
  partySize: z.number().int().min(1).max(100),
  // A guest-chosen table (Choose Your Table). Omitted, the hold auto-picks as before.
  tableId: z.string().min(1).optional(),
  // A guest-chosen section on the active floor plan (#10485).
  sectionId: z.string().min(1).optional(),
});

/**
 * Longest guest name the public booking surfaces accept. A longer unbroken
 * name overflows the confirmation card. The event-request form uses the same
 * length (`EventRequestBodySchema`).
 */
export const GUEST_NAME_MAX_LENGTH = 200;

/**
 * Longest guest email address the public booking surfaces accept (RFC 5321's
 * 254-character limit). Caps `guestEmail` on every unauthenticated
 * hold-confirm / reservation-create endpoint.
 */
export const GUEST_EMAIL_MAX_LENGTH = 254;

/**
 * Longest guest phone number the public booking surfaces accept — generous
 * for international formatting (country code, spaces, parens, extension).
 */
export const GUEST_PHONE_MAX_LENGTH = 32;

/**
 * Longest free-text note the public hold-confirm route accepts. Matches the
 * `specialRequests` cap on `PublicReservationBodySchema` so the booking
 * widget's shared notes field keeps one limit across both public endpoints.
 */
export const GUEST_NOTES_MAX_LENGTH = 500;

/**
 * Names what the deposit is for: a live `holdId` (the deposit is taken before the booking
 * confirms, ADR-040) or an existing `reservationId` (legacy order). The route requires exactly one.
 */
export const PublicDepositBodySchema = z.object({
  reservationId: z.string().min(1).optional(),
  holdId: z.string().min(1).optional(),
  guestEmail: z.email().max(GUEST_EMAIL_MAX_LENGTH).optional(),
  guestName: z.string().max(GUEST_NAME_MAX_LENGTH).optional(),
  guestPhone: z.string().max(GUEST_PHONE_MAX_LENGTH).optional(),
  /**
   * The table upgrade fee the page told the guest is charged when they dine (#14805). Without it the
   * whole deposit is released, since an older page promises that.
   */
  shownUpgradeFeeCents: z.number().int().min(0).optional(),
});

/**
 * Body for the public hold-confirm route (`POST
 * /public/v1/venues/:slug/holds/:holdId/confirm`). Deliberately
 * `ConfirmHoldBodySchema` minus `guestId`: the authenticated staff route may
 * attach a hold to an existing guest record, but an anonymous caller must not
 * be able to name one.
 */
export const PublicHoldConfirmBodySchema = z.object({
  guestName: z.string().max(GUEST_NAME_MAX_LENGTH).describe("Guest name").optional(),
  guestEmail: z.email().max(GUEST_EMAIL_MAX_LENGTH).describe("Guest email").optional(),
  guestPhone: z.string().max(GUEST_PHONE_MAX_LENGTH).describe("Guest phone number").optional(),
  notes: z.string().max(GUEST_NOTES_MAX_LENGTH).describe("Special requests or notes").optional(),
  occasion: OccasionSchema.describe("Occasion for the reservation").optional(),
  seatingPreference: SeatingPreferenceSchema.describe("Guest seating preference").optional(),
  /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
  locale: z.string().max(35).optional(),
  /** Booking channel attribution from ?src= / ?source= (#12879); restricted to public channels. */
  source: PublicReservationSourceSchema.optional(),
});

export const PublicReservationBodySchema = z.object({
  holdId: z.string().min(1),
  guestName: z.string().min(1).max(GUEST_NAME_MAX_LENGTH),
  guestEmail: z.email().max(GUEST_EMAIL_MAX_LENGTH),
  guestPhone: z.string().max(GUEST_PHONE_MAX_LENGTH).optional(),
  specialRequests: z.string().max(500).optional(),
  /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
  locale: z.string().max(35).optional(),
  /** Booking channel attribution from ?src= / ?source= (#12879); restricted to public channels. */
  source: PublicReservationSourceSchema.optional(),
});

export const ModifyReservationBodySchema = z
  .object({
    date: z.iso.date().describe("New reservation date (YYYY-MM-DD)").optional(),
    startTime: z.iso.datetime({ offset: true }).describe("New start time (ISO 8601)").optional(),
    endTime: z.iso.datetime({ offset: true }).describe("New end time (ISO 8601)").optional(),
    // Must track the same venue-configurable ceiling as the sibling PublicHoldBodySchema
    // (#10510, booking-rules.ts LIMITS.largestParty, up to 100): useChangeBooking's confirm()
    // PATCHes through this schema right after selectSlot() holds the same party size through
    // PublicHoldBodySchema, so a lower cap here 400s a guest whose hold the public route just
    // accepted.
    partySize: z.number().int().min(1).max(100).describe("New party size").optional(),
    specialRequests: z.string().max(500).describe("Special requests or notes").optional(),
    holdId: z
      .string()
      .min(1)
      .describe("Hold on the new slot; required for any date, time or party-size change")
      .optional(),
  })
  .describe("Fields to modify via guest self-service");

export const CancelReservationBodySchema = z
  .object({
    cancellationReason: z.string().max(500).describe("Why the guest is cancelling").optional(),
    cancellationNote: z.string().max(500).describe("Free-text cancellation note").optional(),
  })
  .describe("Optional cancellation details supplied via guest self-service");

export const PublicUnsubscribeQuerySchema = z.object({
  token: z.string().optional(),
});

export const PublicWaitlistBodySchema = z.object({
  venueId: z.string(),
  partySize: z.number().int().min(1),
  guestName: z.string().regex(/\S/).max(GUEST_NAME_MAX_LENGTH),
  guestPhone: z.string().max(GUEST_PHONE_MAX_LENGTH),
  guestEmail: z.email().max(SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH).optional(),
  /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
  locale: z.string().max(35).optional(),
});
