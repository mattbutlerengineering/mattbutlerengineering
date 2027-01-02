import type { Experience } from "./golden-hour.js";
import type {
  BookingExperience,
  RemedyPolicy,
  VenueGroupSettings,
  VenueProfile,
  VenueTheme,
} from "./schemas/venue.js";
export type { VenueGroupSettings };

export interface VenueGroup {
  id: string;
  name: string;
  slug: string;
  settings: Record<string, unknown> | null;
  createdAt: string;
}

/**
 * Curated public projection of `Venue` for the unauthenticated booking-widget
 * entry point (`GET /api/v1/venues/by-slug/:slug`). Deliberately omits
 * `venueGroup`/`venueGroupId`, the raw `settings` blob, and timestamps — an
 * anonymous caller must never see them (#4022). Carries only what the public
 * booking page actually reads: `id` (needed for the widget's venue-scoped
 * calls), display `name`, `slug`, `ianaTimezone` (so guest-facing slot times
 * render in the venue's clock rather than the guest's device — #4976), and
 * `operatingHours` (checked via `hasOperatingHours`). Widget-specific
 * settings (max party size, advance booking windows, etc.) come from the
 * separate `PublicVenueConfig` endpoint.
 *
 * `settings.maxPartySize` and `phone` (#4979) are surfaced here too — the
 * page that first resolves the venue by slug needs the real cap before the
 * widget even mounts (to stop capping party size at a hardcoded default),
 * and needs a real contact number for parties above that cap.
 */
export interface PublicVenue {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
  operatingHours: OperatingHours | null;
  settings?: { maxPartySize?: number } | null;
  phone?: string;
}

export interface Venue {
  id: string;
  venueGroupId: string | null;
  venueGroup?: VenueGroup;
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode: string;
  operatingHours: OperatingHours | null;
  settings: VenueSettings | null;
  /** Guests may pick a specific table while booking. Absent means off. */
  guestTableChoice?: boolean;
  depositEnabled?: boolean;
  depositType?: DepositType | null;
  depositAmountCents?: number | null;
  freeCancellationHours?: number | null;
  lateCancellationFeePercent?: number | null;
  noShowFeePercent?: number | null;
  /** True for the public demo template and per-session clones (ADR-109). */
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OperatingHours {
  monday?: DaySchedule;
  tuesday?: DaySchedule;
  wednesday?: DaySchedule;
  thursday?: DaySchedule;
  friday?: DaySchedule;
  saturday?: DaySchedule;
  sunday?: DaySchedule;
}

export interface DaySchedule {
  open: string; // "09:00" 24-hour format
  close: string; // "22:00"
  closed?: boolean;
  /** Public reads only: each opening period of a day that closes between services. */
  periods?: { open: string; close: string }[];
}

export interface PacingRule {
  maxCoversPerSlot: number;
  timeWindowMinutes?: number; // override slot interval
}

export interface DurationRule {
  minPartySize: number;
  maxPartySize: number;
  durationMinutes: number;
}

export interface VenueSettings {
  goldenHourExperiences?: Experience[];
  defaultReservationDuration?: number; // minutes
  maxPartySize?: number;
  /** Contact phone number shown to guests whose party exceeds maxPartySize (#4979). */
  phone?: string;
  /** Where the owner is emailed when a guest requests an event (#11811); no email is sent when unset. */
  ownerNotificationEmail?: string;
  minAdvanceBooking?: number; // hours
  maxAdvanceBooking?: number; // days
  /** Regulars Club members may book this many days past `maxAdvanceBooking` (#9625). */
  memberLeadDays?: number;
  /** Most member-window bookings one member may make in a rolling week; default 2 (#9628). */
  memberWeeklyBookingCap?: number;
  requirePhone?: boolean;
  requireEmail?: boolean;
  /** Send booking confirmation emails (email only). Unset means on (#13791). */
  confirmationEmailEnabled?: boolean;
  /** Send booking reminder emails (email only; SMS unaffected). Unset means on (#13791). */
  reminderEmailEnabled?: boolean;
  /** Email a private feedback link after a completed visit. Unset means off (#14092). */
  postVisitEmailEnabled?: boolean;
  /** Hours to wait after a reservation is marked COMPLETED before sending the post-visit feedback email (default 3, bounded 1..48; #13682). */
  postVisitDelayHours?: number;
  // Availability settings
  slotIntervalMinutes?: number; // default 15
  lastSeatingBuffer?: number; // minutes before close, default 90
  holdDurationMinutes?: number; // default 10
  pacingRules?: PacingRule[];
  durationRules?: DurationRule[];
  /**
   * Number of no-shows that triggers automatic deposit requirement.
   * Risky guests (at or above this threshold) will always see the deposit step.
   * Default: 2
   */
  autoDepositAfterNoShows?: number;
  /** Guests cannot change a booking whose current start is less than this many hours away. */
  guestModificationCutoffHours?: number;
  /** Largest allowed |newPartySize - currentPartySize| for a guest self-service change. */
  guestMaxPartySizeChange?: number;
  /**
   * Public restaurant identity — venue type, cuisines, postal address,
   * website, description (#7250). Lives inside `settings` because `settings`
   * is already `Json?` on the `Venue` row, so this needed no migration. It is
   * the one key in this blob with a published public contract: see
   * `VenueProfileSchema` and `PublicVenueConfig.profile`.
   */
  profile?: VenueProfile;
  /** Owner-editable note shown to guests on the night-of manage page (max 200 chars). */
  tonightNote?: string;
  /** Per-venue palette; validate with `VenueThemeSchema` before use. */
  theme?: VenueTheme;
  /** Opt-in automatic win-back dispatch for lapsing guests (#12879). Off unless explicitly true. */
  autoWinBackEnabled?: boolean;
  /** Opt-in public Guest Concierge Bot on booking widget and public menus (#12949). Off unless true. */
  guestBotEnabled?: boolean;
  /** Optional bookable experiences (tasting menus, chef's counter, etc.) with optional prepayCents (#12879). */
  experiences?: BookingExperience[];
  /** Operator-authored remedy rules the agent's recovery-reply tool grounds drafts in (#13686). */
  remedyPolicy?: RemedyPolicy;
}

export type DepositType = "flat" | "per_person";

export interface DepositConfig {
  enabled: boolean;
  depositType: DepositType | null;
  amountCents: number | null;
  currency: string;
  freeCancellationHours: number | null;
  lateCancellationFeePercent: number | null;
  noShowFeePercent: number | null;
}

export interface CreateVenueGroupRequest {
  name: string;
  slug: string;
  settings?: Partial<VenueGroupSettings> & Record<string, unknown>;
}

export interface UpdateVenueGroupRequest {
  name?: string;
  slug?: string;
  settings?: Partial<VenueGroupSettings> & Record<string, unknown>;
}

export interface CreateVenueRequest {
  venueGroupId?: string;
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode?: string;
  operatingHours?: OperatingHours;
  settings?: VenueSettings;
}

export type VenueSettingsPatch = {
  [K in keyof VenueSettings]?: VenueSettings[K] | null;
} & Record<string, unknown>;

export interface UpdateVenueRequest {
  venueGroupId?: string | null;
  name?: string;
  slug?: string;
  ianaTimezone?: string;
  currencyCode?: string;
  operatingHours?: OperatingHours | null;
  settings?: VenueSettings | null;
  /** Atomic key-level merge into `Venue.settings`; explicit `null` removes that key. */
  settingsPatch?: VenueSettingsPatch;
  guestTableChoice?: boolean;
  /** Safe top-level toggle merged into `settings.autoWinBackEnabled` without clobbering sibling settings (#12879). */
  autoWinBackEnabled?: boolean;
  /** Safe top-level toggle merged into `settings.guestBotEnabled` without clobbering sibling settings (#12949). */
  guestBotEnabled?: boolean;
  depositEnabled?: boolean;
  depositType?: DepositType | null;
  depositAmountCents?: number | null;
  freeCancellationHours?: number | null;
  lateCancellationFeePercent?: number | null;
  noShowFeePercent?: number | null;
}

/**
 * Deposit policy portion of the public (unauthenticated) venue-config response.
 * Mirrors `Venue`'s deposit fields but omits `currency` — the public response
 * carries currency separately as `PublicVenueConfig.currencyCode`.
 */
export interface PublicVenueDeposit {
  enabled: boolean;
  depositType: DepositType | null;
  amountCents: number | null;
  freeCancellationHours: number | null;
  lateCancellationFeePercent: number | null;
  noShowFeePercent: number | null;
}

/** Subset of `VenueSettings` exposed on the public booking-widget config endpoint. */
export interface PublicVenueSettings {
  defaultReservationDuration?: number;
  maxPartySize?: number;
  maxAdvanceBooking?: number;
  slotIntervalMinutes?: number;
  guestBotEnabled?: boolean;
  /** Present and true only when the venue requires it to book (#13792). */
  requireEmail?: boolean;
  requirePhone?: boolean;
}

/** Response shape for `GET /public/v1/venues/:slug` (unauthenticated booking widget). */
export interface PublicVenueConfig {
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode: string;
  operatingHours: OperatingHours | null;
  settings: PublicVenueSettings;
  deposit: PublicVenueDeposit;
  /**
   * Allow-listed projection of `settings.profile` (#7250). `settings` is
   * free-form JSON, so this is built field by field through
   * `toPublicVenueProfile` — never spread — and the route's response
   * serializer drops anything the contract does not declare.
   */
  profile?: VenueProfile;
  /** Allow-listed projection of `settings.theme` via `toPublicVenueTheme`; absent means stock rialto. */
  theme?: VenueTheme;
  /** Active bookable experiences projected via `toPublicBookingExperiences` (#12879). */
  experiences?: BookingExperience[];
  /** True only when the venue's time-upgrade mode is ACTIVE (#13625). Never exposes internal mode. */
  timeUpgradesEnabled?: boolean;
  /** False only when the venue switched confirmation emails off (#13926). */
  confirmationEmailEnabled?: boolean;
  /** False when the deployment cannot send SMS (#14089). Missing means false. */
  smsEnabled?: boolean;
}

/** Request body for `POST /public/v1/venues/:slug/deposits/payment-intent`. */
export interface CreateDepositPaymentIntentRequest {
  /** The deposit is for a hold, before its booking confirms (ADR-040). Name this or `reservationId`. */
  holdId?: string;
  /** The deposit is for an existing reservation. Name this or `holdId`. */
  reservationId?: string;
  guestEmail?: string;
  guestName?: string;
  guestPhone?: string;
  /** The table upgrade fee the page told the guest is charged when they dine (#14805). */
  shownUpgradeFeeCents?: number;
}

/** Stripe intent kind created for a deposit (`setup` for bookings >6 days out, `payment` otherwise). */
export type DepositIntentType = "payment" | "setup";

/** Response shape for `POST /public/v1/venues/:slug/deposits/payment-intent`. */
export interface DepositPaymentIntent {
  clientSecret: string;
  /** Which Stripe confirmation flow the frontend must invoke (`confirmSetup` vs `confirmPayment`). */
  intentType?: DepositIntentType;
  depositId: string;
  amountCents: number;
  currency: string;
  /** The hold's new expiry (ISO), set when the deposit is for a hold: starting payment extends it once. */
  holdExpiresAt?: string;
}
