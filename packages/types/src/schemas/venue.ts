import { z } from "zod";

/**
 * READ-side day schema. Deliberately lenient: stored venues may hold legacy
 * or empty times (#7583) and api-client parses every venue response with it,
 * so tightening it would break venue lists and public pages. Writes are
 * validated by `OperatingHoursWriteSchema`.
 */
export const DayScheduleSchema = z.object({
  open: z.string(),
  close: z.string(),
  closed: z.boolean().optional(),
  periods: z.array(z.object({ open: z.string(), close: z.string() })).optional(),
});

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** WRITE-side day: open days need HH:MM times; a closed day's times are ignored and may be empty. */
const DayScheduleWriteSchema = DayScheduleSchema.superRefine((day, ctx) => {
  if (day.closed === true) return;
  for (const field of ["open", "close"] as const) {
    if (!HH_MM.test(day[field])) {
      ctx.addIssue({
        code: "custom",
        path: [field],
        message: "Expected a time in HH:MM format",
      });
    }
  }
});

/**
 * Write-side operating hours. Fastify's JSON-schema conversion drops
 * `superRefine`, so the venues create/update routes run this explicitly.
 */
export const OperatingHoursWriteSchema = z.looseObject({
  monday: DayScheduleWriteSchema.optional(),
  tuesday: DayScheduleWriteSchema.optional(),
  wednesday: DayScheduleWriteSchema.optional(),
  thursday: DayScheduleWriteSchema.optional(),
  friday: DayScheduleWriteSchema.optional(),
  saturday: DayScheduleWriteSchema.optional(),
  sunday: DayScheduleWriteSchema.optional(),
});

/**
 * Restaurant identity ported from eat-sheet's `tenants` table (#7250). Stored
 * at `Venue.settings.profile` — `settings` is already `Json?`, so there is no
 * migration.
 */
export const VENUE_TYPES = ["fine_dining", "casual", "bar", "cafe"] as const;

export const VenueTypeSchema = z.enum(VENUE_TYPES);

/** Longest `description` an operator may store, in characters. */
export const VENUE_DESCRIPTION_MAX_LENGTH = 280;

/**
 * An http(s) URL, expressed as a `pattern` rather than `z.url()` on purpose.
 * `toRequestJsonSchema` drops a `pattern` that sits next to a `format`, so
 * `z.url()` would reach Fastify's AJV as a bare `format: "uri"` — which accepts
 * `javascript:alert(1)`. Keeping the constraint a pattern means the HTTP
 * boundary itself answers 400 for a non-http(s) URL, and the value is safe to
 * render as an `href`.
 */
const HTTP_URL_PATTERN = /^https?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/;

export const VenueAddressSchema = z.object({
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100),
  region: z.string().min(1).max(100),
  postalCode: z.string().min(1).max(20),
  country: z.string().regex(/^[A-Za-z]{2}$/, "Must be an ISO 3166-1 alpha-2 country code"),
});

/**
 * Every field is optional: a venue that has never filled in a profile is
 * valid, and so is one that filled in only a website.
 */
export const VenueProfileSchema = z.object({
  type: VenueTypeSchema.optional(),
  cuisines: z.array(z.string().min(1).max(50)).max(20).optional(),
  address: VenueAddressSchema.optional(),
  website: z.string().max(200).regex(HTTP_URL_PATTERN, "Must be an http(s) URL").optional(),
  description: z.string().max(VENUE_DESCRIPTION_MAX_LENGTH).optional(),
  /** Owner opt-in: show a read-only floor-plan peek on the public venue page (#12538). Absent = off. */
  showFloorPlan: z.boolean().optional(),
});

export type VenueProfile = z.infer<typeof VenueProfileSchema>;

/**
 * Projects a stored `settings.profile` onto the fields an unauthenticated
 * caller may see. `VenueProfileSchema` **is** the allow-list: `z.object` strips
 * every key it does not declare, recursively, so no operational setting that
 * shares the blob can ride along. Fails closed — an absent, non-object or
 * invalid stored profile yields `{}` rather than a half-validated payload.
 */
export function toPublicVenueProfile(stored: unknown): VenueProfile {
  const parsed = VenueProfileSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : {};
}
const HexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

/** Google Fonts a venue theme may name. Matched exactly, case-sensitive: "inter" is not "Inter". */
export const VENUE_THEME_FONTS = [
  "Playfair Display",
  "Cormorant Garamond",
  "Lora",
  "Merriweather",
  "Libre Baskerville",
  "Inter",
  "Montserrat",
  "Poppins",
  "Work Sans",
  "Raleway",
] as const;

/** https only — same `pattern`-not-`z.url()` reasoning as HTTP_URL_PATTERN above. */
const HTTPS_URL_PATTERN = /^https:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/;

/** Per-venue palette stored at `Venue.settings.theme` — applied over rialto's colour tokens. */
export const VenueThemeSchema = z.object({
  accent: HexColorSchema,
  accentHover: HexColorSchema,
  surface: HexColorSchema.optional(),
  surfaceElevated: HexColorSchema.optional(),
  textPrimary: HexColorSchema.optional(),
  fontFamily: z.enum(VENUE_THEME_FONTS).optional(),
  logoUrl: z.string().max(500).regex(HTTPS_URL_PATTERN, "Must be an https URL").optional(),
  source: z.enum(["extracted", "manual"]),
});

export type VenueTheme = z.infer<typeof VenueThemeSchema>;

/**
 * Projects a stored `settings.theme` onto what an unauthenticated caller may
 * see. `VenueThemeSchema` is the allow-list (undeclared keys are stripped) and
 * the projection fails closed: an absent, non-object or invalid stored theme
 * yields `undefined`, so the guest page renders stock instead of erroring.
 */
export function toPublicVenueTheme(stored: unknown): VenueTheme | undefined {
  const parsed = VenueThemeSchema.safeParse(stored);
  return parsed.success ? parsed.data : undefined;
}

export const BOOKING_EXPERIENCE_NAME_MAX_LENGTH = 80;
export const BOOKING_EXPERIENCE_DESCRIPTION_MAX_LENGTH = 280;
export const MAX_BOOKING_EXPERIENCES = 12;

/**
 * Optional bookable experience configured in `Venue.settings.experiences` (#12879) —
 * e.g. a tasting menu, chef's counter, or patio seating with optional prepayment in cents.
 */
export const BookingExperienceSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(BOOKING_EXPERIENCE_NAME_MAX_LENGTH),
  description: z.string().trim().max(BOOKING_EXPERIENCE_DESCRIPTION_MAX_LENGTH).optional(),
  prepayCents: z.number().int().min(0).max(2_147_483_647).optional(),
  active: z.boolean().default(true),
});

export type BookingExperience = z.infer<typeof BookingExperienceSchema>;

export const BookingExperiencesSchema = z
  .array(BookingExperienceSchema)
  .max(MAX_BOOKING_EXPERIENCES)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
    message: "Experience IDs must be unique",
  });

/**
 * Projects stored `settings.experiences` to active guest-visible experiences.
 * Fails closed to `[]` on invalid or non-array data.
 */
export function toPublicBookingExperiences(stored: unknown): BookingExperience[] {
  const parsed = BookingExperiencesSchema.safeParse(stored);
  return parsed.success ? parsed.data.filter((exp) => exp.active !== false) : [];
}

export const POST_VISIT_DELAY_HOURS_MIN = 1;
export const POST_VISIT_DELAY_HOURS_MAX = 48;
export const POST_VISIT_DELAY_HOURS_DEFAULT = 3;

/** Hours to wait after a reservation is marked COMPLETED before sending post-visit feedback (#13682). */
export const PostVisitDelayHoursSchema = z
  .number()
  .int()
  .min(POST_VISIT_DELAY_HOURS_MIN)
  .max(POST_VISIT_DELAY_HOURS_MAX);

export const MEMBER_LEAD_DAYS_MAX = 365;
export const MEMBER_WEEKLY_CAP_MAX = 50;
/** Early-window bookings per member per rolling week when the venue sets no cap (#9628). */
export const DEFAULT_MEMBER_WEEKLY_CAP = 2;

/** `Venue.settings.memberLeadDays`: days past `maxAdvanceBooking` a Regular may book. */
export const MemberLeadDaysSchema = z.number().int().min(0).max(MEMBER_LEAD_DAYS_MAX);
/** `Venue.settings.memberWeeklyBookingCap`. */
export const MemberWeeklyBookingCapSchema = z.number().int().min(1).max(MEMBER_WEEKLY_CAP_MAX);

/**
 * The head start a Regular actually gets. With no `maxAdvanceBooking` the public window is
 * unlimited, so a configured lead changes nothing and must not be promised.
 */
export function effectiveMemberLeadDays(
  settings: { maxAdvanceBooking?: number; memberLeadDays?: number } | null | undefined
): number {
  return settings?.maxAdvanceBooking === undefined ? 0 : (settings.memberLeadDays ?? 0);
}

/** Where Big Table requests and answers are emailed (`Venue.settings.ownerNotificationEmail`). */
export const OwnerNotificationEmailSchema = z.email().max(254);

/** Longest a remedy policy's free-text field may be, in characters. */
export const REMEDY_TEXT_MAX_LENGTH = 500;
export const TONE_GUIDELINES_MAX_LENGTH = 500;
export const LATE_SEATING_THRESHOLD_MINUTES_MIN = 1;
export const LATE_SEATING_THRESHOLD_MINUTES_MAX = 240;

/**
 * Operator-authored remedy policy stored at `Venue.settings.remedyPolicy`
 * (Durable Lifecycle & Recovery Desk [7/8], #13686). Every field is optional:
 * a venue that never set one up is valid, and the agent's recovery-reply
 * draft tool falls back to `generalRemedy` when no more specific rule fits.
 */
export const RemedyPolicySchema = z.object({
  lateSeatingThresholdMinutes: z
    .number()
    .int()
    .min(LATE_SEATING_THRESHOLD_MINUTES_MIN)
    .max(LATE_SEATING_THRESHOLD_MINUTES_MAX)
    .optional(),
  lateSeatingRemedy: z.string().trim().max(REMEDY_TEXT_MAX_LENGTH).optional(),
  depositDisputeRemedy: z.string().trim().max(REMEDY_TEXT_MAX_LENGTH).optional(),
  generalRemedy: z.string().trim().max(REMEDY_TEXT_MAX_LENGTH).optional(),
  toneGuidelines: z.string().trim().max(TONE_GUIDELINES_MAX_LENGTH).optional(),
});

export type RemedyPolicy = z.infer<typeof RemedyPolicySchema>;

export const VENUE_GROUP_OVERFLOW_WINDOW_MIN = 5;
export const VENUE_GROUP_OVERFLOW_WINDOW_MAX = 240;
export const VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT = 45;

/**
 * Structured settings stored on `VenueGroup.settings` for multi-venue
 * coordination (#13698).
 */
export const VenueGroupSettingsSchema = z.object({
  crossVenueOverflowEnabled: z.boolean().default(false),
  overflowWindowMinutes: z
    .number()
    .int()
    .min(VENUE_GROUP_OVERFLOW_WINDOW_MIN)
    .max(VENUE_GROUP_OVERFLOW_WINDOW_MAX)
    .default(VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT),
  crossVenueRecognitionEnabled: z.boolean().default(false),
});

export type VenueGroupSettings = z.infer<typeof VenueGroupSettingsSchema>;

/**
 * Write-side validation for `VenueGroup.settings`: enforces the known
 * command-center fields while allowing sibling legacy/free-form keys via
 * `looseObject`. Omits `.default()` so partial updates do not clobber stored values.
 */
export const VenueGroupSettingsWriteSchema = z.looseObject({
  crossVenueOverflowEnabled: z.boolean().optional(),
  overflowWindowMinutes: z
    .number()
    .int()
    .min(VENUE_GROUP_OVERFLOW_WINDOW_MIN)
    .max(VENUE_GROUP_OVERFLOW_WINDOW_MAX)
    .optional(),
  crossVenueRecognitionEnabled: z.boolean().optional(),
});

export const VenueGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});

/**
 * Mirrors the Prisma `DepositType` enum. Exported under this name so the
 * prisma-enum-drift guard (scripts/prisma-enum-drift.mjs) pairs it with the
 * database enum — the inline copy it replaces was invisible to that check
 * and drifted silently by construction (#7310).
 */
export const DepositTypeSchema = z.enum(["flat", "per_person"]);

export const VenueSchema = z.object({
  id: z.string(),
  venueGroupId: z.string().nullable(),
  venueGroup: VenueGroupSchema.optional(),
  name: z.string(),
  slug: z.string(),
  ianaTimezone: z.string(),
  currencyCode: z.string(),
  operatingHours: z
    .object({
      monday: DayScheduleSchema.optional(),
      tuesday: DayScheduleSchema.optional(),
      wednesday: DayScheduleSchema.optional(),
      thursday: DayScheduleSchema.optional(),
      friday: DayScheduleSchema.optional(),
      saturday: DayScheduleSchema.optional(),
      sunday: DayScheduleSchema.optional(),
    })
    .nullable(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  /** Guests may pick a specific table while booking. Absent means off. */
  guestTableChoice: z.boolean().optional(),
  depositEnabled: z.boolean().optional(),
  depositType: DepositTypeSchema.nullable().optional(),
  depositAmountCents: z.number().int().nullable().optional(),
  freeCancellationHours: z.number().int().nullable().optional(),
  lateCancellationFeePercent: z.number().int().nullable().optional(),
  noShowFeePercent: z.number().int().nullable().optional(),
  /** True for the public demo template and per-session clones. */
  isDemo: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/**
 * Curated public projection of `VenueSchema` — see `PublicVenue` (#4022).
 * Carries `ianaTimezone` (#4976) so guest-facing booking flows can render
 * slot/reservation times in the venue's clock without depending on the
 * separate `/public/v1` config endpoint.
 */
export const PublicVenueSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  ianaTimezone: z.string(),
  operatingHours: VenueSchema.shape.operatingHours,
  settings: z.object({ maxPartySize: z.number().optional() }).nullable().optional(),
  phone: z.string().optional(),
});

export const PublicVenueDepositSchema = z.object({
  enabled: z.boolean(),
  depositType: DepositTypeSchema.nullable(),
  amountCents: z.number().nullable(),
  freeCancellationHours: z.number().nullable(),
  lateCancellationFeePercent: z.number().nullable(),
  noShowFeePercent: z.number().nullable(),
});

export const PublicVenueConfigSchema = z.object({
  name: z.string(),
  slug: z.string(),
  ianaTimezone: z.string(),
  currencyCode: z.string(),
  operatingHours: VenueSchema.shape.operatingHours,
  settings: z.object({
    defaultReservationDuration: z.number().optional(),
    maxPartySize: z.number().optional(),
    maxAdvanceBooking: z.number().optional(),
    slotIntervalMinutes: z.number().optional(),
    guestBotEnabled: z.boolean().optional(),
    requireEmail: z.boolean().optional(),
    requirePhone: z.boolean().optional(),
  }),
  deposit: PublicVenueDepositSchema,
  /**
   * Venue identity from `settings.profile`, through the allow-list (#7250).
   * Optional so a client on this contract still parses a response from a
   * service that predates it — the service always sends it, possibly `{}`.
   */
  profile: VenueProfileSchema.optional(),
  /** Venue palette from `settings.theme`, through `toPublicVenueTheme`. Absent means stock rialto. */
  theme: VenueThemeSchema.optional(),
  /** Active bookable experiences from `settings.experiences`, through `toPublicBookingExperiences`. */
  experiences: BookingExperiencesSchema.optional(),
  /** True only when the venue's time-upgrade mode is ACTIVE (#13625). Optional for older API servers. */
  timeUpgradesEnabled: z.boolean().optional(),
  /** False only when the venue switched confirmation emails off (#13926). Optional for older API servers. */
  confirmationEmailEnabled: z.boolean().optional(),
  /** False when the deployment cannot send SMS (#14089). Optional for older API servers; clients treat missing as false. */
  smsEnabled: z.boolean().optional(),
});

const DepositIntentTypeSchema = z.enum(["payment", "setup"]);

export const DepositPaymentIntentSchema = z.object({
  clientSecret: z.string(),
  intentType: DepositIntentTypeSchema.optional(),
  depositId: z.string(),
  amountCents: z.number(),
  currency: z.string(),
  holdExpiresAt: z.string().optional(),
});

/** Body of `POST /api/v1/venues/:id/theme/extract`: the venue's own website. */
export const ExtractThemeRequestSchema = z.object({ url: z.string().url().max(2048) });
export type ExtractThemeRequest = z.infer<typeof ExtractThemeRequestSchema>;

/** Ranked brand candidates read off a venue's site. Nothing here is stored. */
export const ExtractThemeResponseSchema = z.object({
  data: z.object({
    colors: z.array(
      z.object({
        hex: HexColorSchema,
        source: z.enum(["css-variable", "theme-color", "frequent"]),
      })
    ),
    fonts: z.array(z.string()),
    logos: z.array(z.string()),
  }),
});
export type ExtractThemeResponse = z.infer<typeof ExtractThemeResponseSchema>;
