import type { TFunction } from "i18next";
import { useReducer, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import enUS from "../../i18n/catalogs/en-US.json";
import {
  PublicReservationSourceSchema,
  type TimeSlot,
  type ReservationHold,
  type Reservation,
  type ReservationSource,
  type DepositConfig,
  type DepositIntentType,
  type PublicSection,
  type PublicVenueConfig,
  type AvailabilityClosure,
  type BookingPaused,
  type OverflowSiblingAvailability,
  type TimeWaitlistEligibleSlot,
  type TimeWaitlistJoinResult,
  type SlotAlertResponse,
  type ClaimSlotAlertResponse,
} from "@mbe/types";
import { ApiClientError, type ManagedReservation, type PublicTableMapTable } from "@mbe/api-client";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { clearClaimedHold, loadClaimedHold, saveClaimedHold } from "./claimed-hold-storage.js";
import type { GuestDetails } from "./GuestDetailsForm.js";
import { effectiveDepositPolicy, provisionalDepositRequired } from "./effectiveDepositPolicy.js";
import { describeGuestApiError, guestProblemDetail } from "../../lib/describe-api-error.js";
import { describeOfferRefusal } from "./time-waitlist-refusal.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import { resolveTimeZone } from "../../utils/format.js";
import { wallTimeInputValue } from "../../utils/venue-wall-time.js";

export type BookingStep =
  | "date-party"
  | "time-slot"
  | "guest-details"
  | "payment"
  | "confirmation"
  | "waitlist-join"
  | "waitlist-confirmation"
  | "time-waitlist-join"
  | "time-waitlist-status"
  | "slot-alert-join"
  | "slot-alert-confirmation";

export interface WaitlistResult {
  statusToken: string;
  position: number;
  estimatedWaitMinutes: number | null;
}

/** A closure that landed between choosing a time and confirming it (ux.md F9.5). */
export interface ClosedMidBooking {
  /** The venue's guest message for the closure. */
  message: string;
  /** The time the guest had chosen, so alternatives can be offered near it. */
  lostTime: string;
}

/** The venue's own closure message, or null when it wrote none and the page words it. */
const ownMessage = (closure: AvailabilityClosure): string | null =>
  closure.isDefault ? null : closure.message;

/** One listing: the open times plus the engine's closure, pause, and eligible waitlist times. */
export interface SlotListing {
  slots: TimeSlot[];
  closure?: AvailabilityClosure;
  bookingPaused?: BookingPaused;
  waitlistTimes?: TimeWaitlistEligibleSlot[];
  waitlistPaused?: boolean;
}

export interface BookingFlowData {
  selectedDate: string | null;
  selectedEndDate: string | null;
  partySize: number;
  /** Optional venue-local preferred time (HH:mm), or null when unspecified (#13119). */
  preferredTime: string | null;
  /** Symmetric acceptable window around `preferredTime` in minutes (#13119). */
  acceptableWindowMinutes: number;
  /** Guest-selectable sections on the venue's active floor plan (#10485). */
  publicSections: PublicSection[];
  /** Chosen section ID, or null for "Any section" (#10485). */
  selectedSectionId: string | null;
  slots: TimeSlot[];
  /** Open sister-venue overflow slots loaded strictly when primary venue is sold out (#13702). */
  overflowSiblings: OverflowSiblingAvailability[];
  /** Full times eligible for the time-based waitlist (`no_table` or `pacing`, waitlist open; ADR-042). */
  waitlistTimes: TimeWaitlistEligibleSlot[];
  selectedWaitlistSlot: TimeWaitlistEligibleSlot | null;
  timeWaitlistResult: TimeWaitlistJoinResult | null;
  waitlistClaimLoading: boolean;
  waitlistClaimError: string | null;
  slotAlertResult: SlotAlertResponse | null;
  slotAlertClaimBanner: { date: string; partySize: number; expiresAt: string } | null;
  slotAlertClaimError: string | null;
  /** The claim link is spent, as opposed to a failure that may pass. */
  slotAlertClaimExpired: boolean;
  /** True while the active hold came from a claimed cancellation backfill alert (#12877). */
  isClaimedBackfillHold: boolean;
  /** The section filter when that hold was claimed: its table is listed under no other. */
  claimedSectionId: string | null;
  selectedSlot: TimeSlot | null;
  slotsLoading: boolean;
  slotsError: string | null;
  /**
   * Closed dates learned from listings, date to guest message. The public
   * API has no range listing, so the date step only knows a date is closed
   * after a listing for it has come back.
   */
  closures: Record<string, string | null>;
  /**
   * Whether the upfront closed-dates feed has succeeded. Until it does (still
   * loading, or failed), the calendar falls back to the venue's weekly closed
   * days from `venueConfig.operatingHours` (#9949).
   */
  closedDatesLoaded: boolean;
  /**
   * The last date (YYYY-MM-DD) the closed-dates feed has confirmed, inclusive
   * — null until a fetch succeeds. The feed's own lookahead is capped
   * (`CLOSED_DATES_LOOKAHEAD_DAYS`), so a venue whose booking window reaches
   * further has dates past this the feed never saw; `DatePartySelector` still
   * falls back to the weekly schedule for those (#11476).
   */
  closedDatesCoverageEnd: string | null;
  /** Online booking is paused venue-wide; from the latest listing. */
  bookingPaused: BookingPaused | null;
  /** Staff paused the date's waitlist, so it is not offered (#14447). */
  waitlistPaused: boolean;
  closedMidBooking: ClosedMidBooking | null;
  /**
   * Choose Your Table: set while the guest is picking a table for `slot`, before any hold exists.
   * `lostRace` is true when the last pick was taken first and the map was refreshed.
   */
  tableChoice: { slot: TimeSlot; tables: PublicTableMapTable[]; lostRace: boolean } | null;
  /** Upgrade fee in cents for the table chosen on Choose Your Table; null for "Any table" or free tables (#12876). */
  selectedTableUpgradeFeeCents: number | null;
  hold: ReservationHold | null;
  holdLoading: boolean;
  holdError: string | null;
  reservation: Reservation | null;
  /**
   * True after the guest leaves the confirmation (pagehide) until a restore
   * has re-read the reservation. The frozen back-forward-cache snapshot must
   * not still say CONFIRMED.
   */
  confirmationRevalidating: boolean;
  /**
   * Self-service manage/cancel token returned alongside the confirmed
   * reservation — threaded through to ConfirmationView so guests get a
   * working "Cancel Reservation" link instead of a dead-end button (#4978).
   */
  manageToken: string | null;
  confirmLoading: boolean;
  confirmError: string | null;
  depositConfig: DepositConfig | null;
  /**
   * Whether a deposit is required for this flow. Before confirmation this is
   * a provisional guess derived from the venue's general policy alone (risk
   * is not yet known); `CONFIRM_SUCCESS_WITH_DEPOSIT` / `_NO_DEPOSIT`
   * overwrite it with the final, risk-aware outcome — the single source of
   * truth the step set and indicator derive from.
   */
  depositRequired: boolean;
  /**
   * True ONLY when the server answered 402 for a booking on a venue whose general
   * deposit policy is disabled (e.g. risky-guest override). Distinct from
   * `depositRequired`, which is also true when a paid table upgrade triggers
   * payment without the disabled venue base deposit applying (#12876).
   */
  serverRequiresBaseDeposit: boolean;
  depositPaymentIntentId: string | null;
  /** Hoisted clientSecret + intentType keyed by holdId so Back -> Forward reuses the same intent (ADR-040, #12870). */
  paymentIntentSecret: {
    holdId: string;
    clientSecret: string;
    intentType?: DepositIntentType;
    amountCents?: number;
  } | null;
  /** What the paid intent authorized; outlives `paymentIntentSecret` for the confirmation (#15456). */
  chargedDepositCents: number | null;
  waitlistResult: WaitlistResult | null;
  /**
   * The venue's full public config (name + ianaTimezone, among other fields),
   * fetched once alongside the deposit config when `venueSlug` is present.
   * Threaded down to `ConfirmationView` for the "Add to calendar" actions —
   * null until the fetch resolves, or if `venueSlug` was never provided.
   */
  venueConfig: PublicVenueConfig | null;
  /** Whether the venue config fetch has finished, whether it succeeded or failed. */
  venueConfigSettled: boolean;
  /**
   * The guest details form's fields, lifted here (not owned by
   * `GuestDetailsForm`'s local state) so `EXPIRE_HOLD` doesn't wipe what the
   * guest already typed — the form unmounts when the step falls back to
   * "time-slot", but this survives and re-seeds the form once a new hold
   * succeeds.
   */
  guestDetails: GuestDetails;
}

interface BookingFlowState {
  step: BookingStep;
  data: BookingFlowData;
}

type BookingFlowAction =
  | { type: "SET_DATE"; date: string | null }
  | { type: "SET_END_DATE"; date: string | null }
  | { type: "SET_PARTY_SIZE"; size: number }
  | { type: "SET_PREFERRED_TIME"; time: string | null }
  | { type: "SET_ACCEPTABLE_WINDOW_MINUTES"; minutes: number }
  | { type: "SET_PUBLIC_SECTIONS"; sections: PublicSection[] }
  | { type: "SET_SECTION"; sectionId: string | null; reloadSlots: boolean }
  | { type: "GO_TO_TIME_SLOT"; depositRequired: boolean }
  | { type: "GO_TO_TIME_SLOT_KEEP_CLAIM_HOLD"; depositRequired: boolean }
  | {
      type: "REOPEN_TABLE_CHOICE";
      slot: TimeSlot;
      tables: PublicTableMapTable[];
      depositRequired: boolean;
    }
  | { type: "GO_TO_DATE_PARTY"; depositRequired: boolean }
  | { type: "SET_SLOTS"; listing: SlotListing }
  | { type: "SET_OVERFLOW_SIBLINGS"; siblings: OverflowSiblingAvailability[] }
  | { type: "SELECT_SLOT"; slot: TimeSlot }
  | { type: "CLOSED_MID_BOOKING"; message: string }
  | { type: "CLOSED_DATES_REQUESTED" }
  | { type: "SET_CLOSED_DATES"; closures: Record<string, string | null>; through: string }
  | { type: "SET_SLOTS_ERROR"; error: string }
  | { type: "HOLD_START"; slot: TimeSlot }
  | { type: "TABLE_CHOICE_OPEN"; slot: TimeSlot; tables: PublicTableMapTable[]; lostRace: boolean }
  | {
      type: "HOLD_SUCCESS";
      hold: ReservationHold;
      slot: TimeSlot;
      upgradeFeeCents: number | null;
      depositRequired: boolean;
    }
  | { type: "HOLD_ERROR"; error: string }
  | { type: "CONFIRM_START" }
  | { type: "CONFIRM_SUCCESS_NO_DEPOSIT"; reservation: Reservation; manageToken: string | null }
  /** Payment comes before confirmation (ADR-040): the hold is kept while the deposit is taken. */
  | { type: "GO_TO_PAYMENT"; serverRequiresBaseDeposit: boolean }
  /** Return from payment to guest details while keeping the hold and details intact, resetting depositRequired to provisional policy. */
  | { type: "GO_TO_GUEST_DETAILS"; depositRequired: boolean }
  /** Record the intent clientSecret + type created for a hold so it survives PaymentStep unmount. */
  | {
      type: "SET_PAYMENT_INTENT_SECRET";
      holdId: string;
      clientSecret: string;
      intentType?: DepositIntentType;
      amountCents?: number;
    }
  /** Starting payment extends the hold once; the server answers with its new expiry. */
  | { type: "HOLD_EXTENDED"; expiresAt: string }
  | {
      type: "PAID_CONFIRM_SUCCESS";
      reservation: Reservation;
      manageToken: string | null;
      paymentIntentId: string;
    }
  | { type: "CONFIRMATION_REVALIDATE_START" }
  | { type: "CONFIRMATION_REFRESHED"; reservation: ManagedReservation }
  | { type: "CONFIRM_ERROR"; error: string }
  | { type: "EXPIRE_HOLD"; error: string }
  | { type: "RESET"; selectedDate: string; depositRequired: boolean }
  | { type: "SET_DEPOSIT_CONFIG"; config: DepositConfig | null; depositRequired: boolean }
  | { type: "SET_VENUE_CONFIG"; config: PublicVenueConfig }
  | { type: "VENUE_CONFIG_FAILED" }
  | { type: "GO_TO_WAITLIST_JOIN" }
  | { type: "WAITLIST_JOINED"; result: WaitlistResult }
  | { type: "GO_TO_TIME_WAITLIST_JOIN"; slot: TimeWaitlistEligibleSlot }
  | { type: "TIME_WAITLIST_JOINED"; result: TimeWaitlistJoinResult }
  | { type: "TIME_WAITLIST_CLAIM_START" }
  | { type: "TIME_WAITLIST_CLAIM_SUCCESS"; hold: ReservationHold; slot: TimeSlot }
  | { type: "TIME_WAITLIST_CLAIM_ERROR"; error: string }
  | { type: "GO_TO_SLOT_ALERT_JOIN" }
  | { type: "SLOT_ALERT_CREATED"; result: SlotAlertResponse }
  | {
      type: "SLOT_ALERT_CLAIM_SUCCESS";
      hold: ReservationHold;
      slot: TimeSlot;
      expiresAt: string;
    }
  | { type: "SLOT_ALERT_CLAIM_ERROR"; error: string; expired: boolean }
  | { type: "SET_GUEST_DETAILS"; details: GuestDetails };

const DEFAULT_ACCEPTABLE_WINDOW_MINUTES = 30;
/** Default venue-local time (HH:mm) for overflow lookup when the guest left preferred time as "Any time". */
const DEFAULT_OVERFLOW_PREFERRED_TIME = "19:00";

const INITIAL_DATA: BookingFlowData = {
  selectedDate: null,
  selectedEndDate: null,
  partySize: 2,
  preferredTime: null,
  acceptableWindowMinutes: DEFAULT_ACCEPTABLE_WINDOW_MINUTES,
  publicSections: [],
  selectedSectionId: null,
  slots: [],
  overflowSiblings: [],
  waitlistTimes: [],
  selectedWaitlistSlot: null,
  timeWaitlistResult: null,
  waitlistClaimLoading: false,
  waitlistClaimError: null,
  slotAlertResult: null,
  slotAlertClaimBanner: null,
  slotAlertClaimError: null,
  slotAlertClaimExpired: false,
  isClaimedBackfillHold: false,
  claimedSectionId: null,
  selectedSlot: null,
  slotsLoading: false,
  slotsError: null,
  closures: {},
  closedDatesLoaded: false,
  closedDatesCoverageEnd: null,
  bookingPaused: null,
  waitlistPaused: false,
  closedMidBooking: null,
  tableChoice: null,
  selectedTableUpgradeFeeCents: null,
  hold: null,
  holdLoading: false,
  holdError: null,
  reservation: null,
  confirmationRevalidating: false,
  manageToken: null,
  confirmLoading: false,
  confirmError: null,
  depositConfig: null,
  depositRequired: false,
  serverRequiresBaseDeposit: false,
  depositPaymentIntentId: null,
  paymentIntentSecret: null,
  chargedDepositCents: null,
  waitlistResult: null,
  venueConfig: null,
  venueConfigSettled: false,
  guestDetails: { name: "", email: "", phone: "", notes: "" },
};

/**
 * Builds the initial (or reset) flow state with `selectedDate` defaulted to
 * "today" in the venue's timezone (#4981) — the guest's first screen used to
 * show an empty date input and a disabled CTA with no explanation. Falls
 * back to the device clock when `venueTimezone` isn't known yet;
 * see `venueDate`. An `initialDraft` replaces those defaults.
 */
function createInitialState({
  venueTimezone,
  initialDraft,
}: Pick<UseBookingFlowDeps, "venueTimezone" | "initialDraft">): BookingFlowState {
  return {
    step: "date-party",
    data: {
      ...INITIAL_DATA,
      selectedDate: initialDraft?.date ?? venueDate(new Date(), venueTimezone),
      partySize: initialDraft?.partySize ?? INITIAL_DATA.partySize,
    },
  };
}

/**
 * Shown when the widget is embedded without a `venueSlug` (#4487). Holding
 * requires the slug-scoped public route, so there is nothing to fall back to —
 * the guest gets an honest dead end instead of a 401 from the staff route.
 */
export const MISSING_VENUE_SLUG_ERROR = enUS.bookingWidget.errors.missingVenueSlug;

/** Step keys when no deposit is required — single source of truth for step-set derivation. */
const STEP_KEYS_NO_DEPOSIT: BookingStep[] = ["date-party", "time-slot", "guest-details"];
/** Step keys when a deposit is required — appends the "payment" step. */
const STEP_KEYS_WITH_DEPOSIT: BookingStep[] = [
  "date-party",
  "time-slot",
  "guest-details",
  "payment",
];

/**
 * Derives the step set from the deposit verdict alone — a plain function,
 * directly unit-testable without rendering the hook or a component.
 */
export function deriveStepKeys(depositRequired: boolean): BookingStep[] {
  return depositRequired ? STEP_KEYS_WITH_DEPOSIT : STEP_KEYS_NO_DEPOSIT;
}

/** Waits before each confirm attempt after paying, to outlast the webhook that marks the deposit held. */
const PAYMENT_CONFIRM_DELAYS_MS = [0, 500, 1000, 2000, 3000] as const;

export function confirmBody(details: GuestDetails, locale: string, source?: ReservationSource) {
  const publicSource = source ? PublicReservationSourceSchema.safeParse(source) : null;
  return {
    guestName: details.name,
    guestEmail: details.email || undefined,
    guestPhone: details.phone || undefined,
    notes: details.notes || undefined,
    ...(details.occasion ? { occasion: details.occasion } : {}),
    ...(details.seatingPreference ? { seatingPreference: details.seatingPreference } : {}),
    locale,
    ...(publicSource?.success ? { source: publicSource.data } : {}),
  };
}

/** Gate refusal reasons that mean the venue is not open at the chosen time. */
const CLOSURE_REASONS: ReadonlySet<string> = new Set(["closed", "outside_service"]);

/** How far ahead the calendar learns about closures up front (the API's own cap). */
const CLOSED_DATES_LOOKAHEAD_DAYS = 60;

/** The guest message of a gate refusal for a closed time, or null for any other error. */
function outsideAvailabilityMessage(error: unknown, t: TFunction): string | null {
  if (typeof error !== "object" || error === null || !("problemDetails" in error)) return null;
  const problem = (
    error as {
      problemDetails: {
        code?: unknown;
        reason?: unknown;
        detail?: unknown;
        guestMessage?: unknown;
      };
    }
  ).problemDetails;
  if (problem.code !== "outside-availability") return null;
  // Only a closed venue makes "this time just closed" true; a blocked table or
  // a closed booking type is an ordinary refusal and keeps its own message.
  if (!CLOSURE_REASONS.has(String(problem.reason))) return null;
  return guestProblemDetail(problem, t) ?? t("guestApiError.timeUnavailable");
}

function reducer(state: BookingFlowState, action: BookingFlowAction): BookingFlowState {
  switch (action.type) {
    case "SET_DATE":
      return { ...state, data: { ...state.data, selectedDate: action.date } };

    case "SET_END_DATE":
      return { ...state, data: { ...state.data, selectedEndDate: action.date } };

    case "SET_PARTY_SIZE":
      return { ...state, data: { ...state.data, partySize: action.size, tableChoice: null } };

    case "SET_PREFERRED_TIME":
      return { ...state, data: { ...state.data, preferredTime: action.time } };

    case "SET_ACCEPTABLE_WINDOW_MINUTES":
      return { ...state, data: { ...state.data, acceptableWindowMinutes: action.minutes } };

    case "SET_PUBLIC_SECTIONS":
      return { ...state, data: { ...state.data, publicSections: action.sections } };

    case "SET_SECTION":
      return {
        ...state,
        data: {
          ...state.data,
          selectedSectionId: action.sectionId,
          selectedSlot: null,
          tableChoice: null,
          holdError: null,
          ...(action.reloadSlots
            ? { slotsLoading: true, slotsError: null, overflowSiblings: [] }
            : {}),
        },
      };

    case "GO_TO_TIME_SLOT":
      return {
        step: "time-slot",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          selectedSlot: null,
          overflowSiblings: [],
          hold: null,
          reservation: null,
          manageToken: null,
          paymentIntentSecret: null,
          chargedDepositCents: null,
          depositRequired: action.depositRequired,
          slotsLoading: true,
          slotsError: null,
          holdLoading: false,
          holdError: null,
          closedMidBooking: null,
          tableChoice: null,
          selectedTableUpgradeFeeCents: null,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
        },
      };

    case "GO_TO_TIME_SLOT_KEEP_CLAIM_HOLD":
      return {
        step: "time-slot",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          paymentIntentSecret: null,
          depositRequired: action.depositRequired,
          slotsLoading: true,
          slotsError: null,
          holdLoading: false,
          holdError: null,
          tableChoice: null,
        },
      };

    case "REOPEN_TABLE_CHOICE":
      return {
        step: "time-slot",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          selectedSlot: action.slot,
          hold: null,
          paymentIntentSecret: null,
          depositRequired: action.depositRequired,
          holdLoading: false,
          holdError: null,
          tableChoice: { slot: action.slot, tables: action.tables, lostRace: false },
          selectedTableUpgradeFeeCents: null,
        },
      };

    case "GO_TO_DATE_PARTY":
      return {
        step: "date-party",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          selectedSlot: null,
          slots: [],
          overflowSiblings: [],
          waitlistTimes: [],
          selectedWaitlistSlot: null,
          hold: null,
          holdLoading: false,
          holdError: null,
          paymentIntentSecret: null,
          depositRequired: action.depositRequired,
          closedMidBooking: null,
          tableChoice: null,
          selectedTableUpgradeFeeCents: null,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
        },
      };

    case "SET_SLOTS": {
      const listing = withHeldSlot(action.listing, claimedSlot(state.data));
      const date = state.data.selectedDate;
      const { [date ?? ""]: _previous, ...otherClosures } = state.data.closures;
      const closures =
        date && listing.closure
          ? { ...otherClosures, [date]: ownMessage(listing.closure) }
          : otherClosures;
      const hasSoldOut = listing.slots.length === 0 && !listing.closure && !listing.bookingPaused;
      return {
        ...state,
        data: {
          ...state.data,
          slots: listing.slots,
          overflowSiblings: hasSoldOut ? state.data.overflowSiblings : [],
          waitlistTimes: listing.waitlistTimes ?? [],
          closures,
          bookingPaused: listing.bookingPaused ?? null,
          waitlistPaused: listing.waitlistPaused === true,
          slotsLoading: false,
          slotsError: null,
        },
      };
    }

    case "SET_OVERFLOW_SIBLINGS":
      return {
        ...state,
        data: { ...state.data, overflowSiblings: action.siblings },
      };

    case "SELECT_SLOT":
      return { ...state, data: { ...state.data, selectedSlot: action.slot } };

    case "CLOSED_DATES_REQUESTED":
      // A new (wider) window is loading: the weekly fallback covers it until it lands.
      return {
        ...state,
        data: { ...state.data, closedDatesLoaded: false, closedDatesCoverageEnd: null },
      };

    case "SET_CLOSED_DATES":
      // What a listing already learned about a date wins over the upfront list.
      return {
        ...state,
        data: {
          ...state.data,
          closures: { ...action.closures, ...state.data.closures },
          closedDatesLoaded: true,
          closedDatesCoverageEnd: action.through,
        },
      };

    case "CLOSED_MID_BOOKING":
      return {
        step: "time-slot",
        data: {
          ...state.data,
          hold: null,
          paymentIntentSecret: null,
          selectedSlot: null,
          confirmLoading: false,
          confirmError: null,
          slotsLoading: true,
          closedMidBooking: {
            message: action.message,
            lostTime: state.data.selectedSlot?.time ?? "",
          },
        },
      };

    case "SET_SLOTS_ERROR":
      return {
        ...state,
        data: { ...state.data, slotsError: action.error, slotsLoading: false },
      };

    case "HOLD_START":
      return {
        ...state,
        data: { ...state.data, holdLoading: true, holdError: null },
      };

    case "HOLD_SUCCESS":
      return {
        step: "guest-details",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          hold: action.hold,
          paymentIntentSecret: null,
          selectedSlot: action.slot,
          holdLoading: false,
          holdError: null,
          tableChoice: null,
          selectedTableUpgradeFeeCents: action.upgradeFeeCents,
          depositRequired: action.depositRequired,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
        },
      };

    case "TABLE_CHOICE_OPEN":
      return {
        ...state,
        data: {
          ...state.data,
          holdLoading: false,
          holdError: null,
          tableChoice: { slot: action.slot, tables: action.tables, lostRace: action.lostRace },
        },
      };

    case "HOLD_ERROR":
      return {
        ...state,
        data: { ...state.data, holdError: action.error, holdLoading: false },
      };

    case "CONFIRM_START":
      return {
        ...state,
        data: { ...state.data, confirmLoading: true, confirmError: null },
      };

    case "CONFIRM_SUCCESS_NO_DEPOSIT":
      return {
        step: "confirmation",
        data: {
          ...state.data,
          // The server turned the hold into this reservation, so it is consumed:
          // clearing it keeps the expiry timer (and onHoldChange) from acting on
          // a hold that no longer protects anything — payment and confirmation
          // both come after creation.
          hold: null,
          paymentIntentSecret: null,
          reservation: action.reservation,
          manageToken: action.manageToken,
          confirmLoading: false,
          confirmError: null,
          depositRequired: false,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
        },
      };

    case "GO_TO_PAYMENT":
      // The hold stays: it is what keeps the table while the guest pays (ADR-040).
      return {
        step: "payment",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          depositRequired: true,
          serverRequiresBaseDeposit: action.serverRequiresBaseDeposit,
        },
      };

    case "GO_TO_GUEST_DETAILS":
      return {
        step: "guest-details",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          depositRequired: action.depositRequired,
          serverRequiresBaseDeposit: false,
        },
      };

    case "SET_PAYMENT_INTENT_SECRET":
      return {
        ...state,
        data: {
          ...state.data,
          paymentIntentSecret: {
            holdId: action.holdId,
            clientSecret: action.clientSecret,
            ...(action.intentType ? { intentType: action.intentType } : {}),
            amountCents: action.amountCents,
          },
        },
      };

    case "HOLD_EXTENDED":
      if (!state.data.hold) return state;
      return {
        ...state,
        data: { ...state.data, hold: { ...state.data.hold, expiresAt: action.expiresAt } },
      };

    case "PAID_CONFIRM_SUCCESS":
      return {
        step: "confirmation",
        data: {
          ...state.data,
          // The server turned the paid hold into this reservation, so the hold is consumed.
          hold: null,
          paymentIntentSecret: null,
          chargedDepositCents: state.data.paymentIntentSecret?.amountCents ?? null,
          reservation: action.reservation,
          manageToken: action.manageToken,
          depositPaymentIntentId: action.paymentIntentId,
          confirmLoading: false,
          confirmError: null,
          depositRequired: true,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
        },
      };

    case "CONFIRM_ERROR":
      return {
        ...state,
        data: { ...state.data, confirmError: action.error, confirmLoading: false },
      };

    case "CONFIRMATION_REVALIDATE_START":
      if (state.step !== "confirmation") return state;
      return {
        ...state,
        data: { ...state.data, confirmationRevalidating: true },
      };

    case "CONFIRMATION_REFRESHED": {
      if (state.step !== "confirmation" || !state.data.reservation) return state;
      const current = state.data.reservation;
      const fresh = action.reservation;
      return {
        ...state,
        data: {
          ...state.data,
          confirmationRevalidating: false,
          reservation: {
            ...current,
            date: fresh.date,
            startTime: fresh.startTime,
            endTime: fresh.endTime,
            partySize: fresh.partySize,
            guestName: fresh.guestName,
            guestEmail: fresh.guestEmail,
            status: fresh.status,
            notes: fresh.notes,
          },
        },
      };
    }

    case "EXPIRE_HOLD":
      return {
        step: "time-slot",
        data: {
          ...state.data,
          confirmLoading: false,
          confirmError: null,
          hold: null,
          paymentIntentSecret: null,
          holdError: action.error,
          selectedTableUpgradeFeeCents: null,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: false,
          slotsLoading: true,
        },
      };

    case "RESET":
      // Clears the guest's booking draft but keeps what is true of the venue:
      // its config, deposit policy and closed dates are fetched once per mount
      // and nothing re-fetches them (#9970). `depositRequired` goes back to
      // the provisional verdict, since CONFIRM_SUCCESS_* overwrote it with
      // the last guest's outcome.
      return {
        step: "date-party",
        data: {
          ...INITIAL_DATA,
          selectedDate: action.selectedDate,
          depositRequired: action.depositRequired,
          depositConfig: state.data.depositConfig,
          venueConfig: state.data.venueConfig,
          venueConfigSettled: state.data.venueConfigSettled,
          publicSections: state.data.publicSections,
          closures: state.data.closures,
          closedDatesLoaded: state.data.closedDatesLoaded,
          closedDatesCoverageEnd: state.data.closedDatesCoverageEnd,
        },
      };

    case "SET_DEPOSIT_CONFIG":
      // Provisional pre-confirm guess (risk isn't known yet); CONFIRM_SUCCESS_*
      // overwrites this with the final, risk-aware outcome. `depositRequired`
      // is computed by the caller via `provisionalDepositRequired` — the
      // shared deposit-verdict module — so it can never independently drift
      // from it, and it agrees with the confirm-time verdict on whether
      // Stripe is configured for this venue.
      return {
        ...state,
        data: {
          ...state.data,
          depositConfig: action.config,
          // Preserve upgrade-fee depositRequired if a slow venue-config fetch resolves after HOLD_SUCCESS.
          depositRequired:
            action.depositRequired ||
            ((state.data.selectedTableUpgradeFeeCents ?? 0) > 0 && state.data.depositRequired),
        },
      };

    case "SET_VENUE_CONFIG":
      return {
        ...state,
        data: { ...state.data, venueConfig: action.config, venueConfigSettled: true },
      };

    case "VENUE_CONFIG_FAILED":
      return { ...state, data: { ...state.data, venueConfigSettled: true } };

    case "GO_TO_WAITLIST_JOIN":
      return { ...state, step: "waitlist-join" };

    case "WAITLIST_JOINED":
      return {
        step: "waitlist-confirmation",
        data: { ...state.data, waitlistResult: action.result },
      };

    case "GO_TO_TIME_WAITLIST_JOIN":
      return {
        step: "time-waitlist-join",
        data: { ...state.data, selectedWaitlistSlot: action.slot },
      };

    case "TIME_WAITLIST_JOINED":
      return {
        step: "time-waitlist-status",
        data: { ...state.data, timeWaitlistResult: action.result, waitlistClaimError: null },
      };

    case "TIME_WAITLIST_CLAIM_START":
      return {
        ...state,
        data: { ...state.data, waitlistClaimLoading: true, waitlistClaimError: null },
      };

    case "TIME_WAITLIST_CLAIM_SUCCESS":
      return {
        step: "guest-details",
        data: {
          ...state.data,
          selectedDate: action.hold.date,
          partySize: action.hold.partySize,
          hold: action.hold,
          paymentIntentSecret: null,
          selectedSlot: action.slot,
          holdLoading: false,
          holdError: null,
          tableChoice: null,
          waitlistClaimLoading: false,
          waitlistClaimError: null,
          slotAlertClaimBanner: null,
          isClaimedBackfillHold: true,
          claimedSectionId: state.data.selectedSectionId,
        },
      };

    case "TIME_WAITLIST_CLAIM_ERROR":
      return {
        ...state,
        data: { ...state.data, waitlistClaimLoading: false, waitlistClaimError: action.error },
      };

    case "GO_TO_SLOT_ALERT_JOIN":
      return { ...state, step: "slot-alert-join" };

    case "SLOT_ALERT_CREATED":
      return {
        step: "slot-alert-confirmation",
        data: { ...state.data, slotAlertResult: action.result },
      };

    case "SLOT_ALERT_CLAIM_SUCCESS":
      return {
        step: "guest-details",
        data: {
          ...state.data,
          selectedDate: action.hold.date,
          partySize: action.hold.partySize,
          hold: action.hold,
          selectedSlot: action.slot,
          holdLoading: false,
          holdError: null,
          tableChoice: null,
          selectedTableUpgradeFeeCents: null,
          paymentIntentSecret: null,
          serverRequiresBaseDeposit: false,
          slotAlertClaimBanner: {
            date: action.hold.date,
            partySize: action.hold.partySize,
            expiresAt: action.expiresAt,
          },
          slotAlertClaimError: null,
          isClaimedBackfillHold: true,
          claimedSectionId: state.data.selectedSectionId,
        },
      };

    case "SLOT_ALERT_CLAIM_ERROR":
      return {
        ...state,
        data: {
          ...state.data,
          slotAlertClaimBanner: null,
          slotAlertClaimError: action.error,
          slotAlertClaimExpired: action.expired,
        },
      };

    case "SET_GUEST_DETAILS":
      return {
        ...state,
        data: { ...state.data, guestDetails: action.details },
      };

    default:
      return state;
  }
}

export interface BookingFlowActions {
  setSelectedDate: (date: string | null) => void;
  setSelectedEndDate: (date: string | null) => void;
  setPartySize: (size: number) => void;
  /** Set optional venue-local preferred time (HH:mm) or null for "Any time" (#13119). */
  setPreferredTime: (time: string | null) => void;
  /** Set symmetric acceptable window around `preferredTime` in minutes (#13119). */
  setAcceptableWindowMinutes: (minutes: number) => void;
  /** Choose a seating section (or null for "Any section") and refresh slots (#10485). */
  setSelectedSectionId: (sectionId: string | null) => void;
  goToTimeSlot: () => void;
  goToDateParty: () => void;
  goToGuestDetails: () => void;
  goToPayment: () => void;
  reopenTableChoice: (slot: TimeSlot, tables: PublicTableMapTable[]) => void;
  goToTimeSlotKeepingClaimHold: () => void;
  selectSlotAndHold: (slot: TimeSlot) => Promise<boolean>;
  /** Hold the table picked on the Choose Your Table step; `null` is "Any table". */
  chooseTable: (tableId: string | null) => Promise<void>;
  confirmReservation: (details: GuestDetails) => Promise<void>;
  /** The card is authorised: confirm the held booking, waiting out the webhook if it is slow. */
  handleDepositSuccess: (paymentIntentId: string) => Promise<void>;
  /** The payment step started a payment, which extended the hold once to `expiresAt`. */
  handleHoldExtended: (expiresAt: string) => void;
  /** Record the intent clientSecret + type created for a hold so it survives step navigation. */
  setPaymentIntentSecret: (
    holdId: string,
    clientSecret: string,
    intentType?: DepositIntentType,
    amountCents?: number
  ) => void;
  resetFlow: () => void;
  goToWaitlistJoin: () => void;
  handleWaitlistJoined: (result: WaitlistResult) => void;
  goToTimeWaitlistJoin: (slot: TimeWaitlistEligibleSlot) => void;
  handleTimeWaitlistJoined: (result: TimeWaitlistJoinResult) => void;
  claimTimeWaitlist: (claimToken: string) => Promise<void>;
  goToSlotAlertJoin: () => void;
  handleSlotAlertCreated: (result: SlotAlertResponse) => void;
  setGuestDetails: (details: GuestDetails) => void;
}

export interface BookingFlowResult {
  state: BookingStep;
  data: BookingFlowData;
  actions: BookingFlowActions;
  /** The step set for this flow, derived from `data.depositRequired` — the single source of truth. */
  stepKeys: BookingStep[];
  /** Index of the current step within `stepKeys`; always valid since both step sets share it. */
  currentStepIndex: number;
  /**
   * The last date the calendar lets a guest pick, or undefined when unbounded.
   * The server clamps the closed-dates feed to the booking window itself (#10120).
   */
  bookableThrough?: string;
}

export interface UseBookingFlowDeps {
  /** The public (unauthenticated) api client — the injected seam for the whole flow's effects. */
  api: BookingWidgetApiClient;
  /**
   * Slug backing every public endpoint this flow calls — venue config, guest
   * risk, and (since #4487) the whole hold lifecycle, which now goes through
   * `/public/v1/venues/:slug/holds` instead of the authenticated staff hold
   * routes. Omitting it skips deposit config and risk gating as before, and
   * additionally makes holding impossible: `selectSlotAndHold` reports an
   * error rather than calling a route that would 401.
   */
  venueSlug?: string;
  /** Present when the venue's Stripe integration is configured; required (with venueSlug) for a deposit to ever be required. */
  stripePublishableKey?: string;
  /**
   * Notified whenever the flow's active (unconfirmed) hold changes —
   * created, released, expired, or consumed by a successful confirm. Lets
   * the embedding page track the hold so it can release it if the guest
   * closes the tab before confirming (#4978). `sessionId` travels alongside
   * the hold id because releasing a hold requires the same `x-session-id`
   * used to create it, which lives inside `api.holds`, not component state.
   */
  onHoldChange?: (info: { holdId: string; sessionId: string | null } | null) => void;
  /**
   * IANA timezone the venue operates in — used to default `selectedDate` to
   * "today" on the venue's clock rather than a UTC midnight boundary
   * (#4981). Omit only when unknown; falls back to the device clock.
   */
  venueTimezone?: string;
  /** An explicit last bookable date (YYYY-MM-DD); wins over the venue's `maxAdvanceBooking`. */
  maxDate?: string;
  /** The venue's phone number, shown when a deposit is owed but cannot be taken online. */
  venuePhone?: string;
  /** Extra days a verified member may book beyond the public window (#9627). */
  memberLeadDays?: number;
  /** The date and party size to start from, e.g. those of a booking being changed. Read once. */
  initialDraft?: { date: string; partySize: number };
  /** Optional prefill handed off from the read-only Guest Concierge Bot (#12949). */
  prefill?: {
    key: string;
    date: string;
    partySize: number;
    timeSlot?: string;
    sectionId?: string | null;
    tableId?: string | null;
  } | null;
  /** One-shot claim token from a time-based waitlist SMS offer link (`?waitlistClaim=...`, ADR-042). */
  waitlistClaimToken?: string;
  /** Booking channel attribution resolved from `?src=` / `?source=` (#12879). */
  bookingSource?: ReservationSource;
  /** One-shot claim token from a cancellation backfill alert link (`?claim=...`, #12877). */
  slotAlertClaimToken?: string;
  /** Already-claimed slot alert payload handed off from ManageSlotAlertPage (#13122). */
  claimedSlotAlert?: ClaimSlotAlertResponse;
  /** Optional already-fetched venue config to skip duplicate public config fetch on mount. */
  initialVenueConfig?: PublicVenueConfig;
}

const isSameInstant = (a: string, b: string): boolean => Date.parse(a) === Date.parse(b);

/** The time of the table a guest claimed from a link, while the section filter it was claimed under is on. */
function claimedSlot(data: BookingFlowData): TimeSlot | null {
  const { hold, isClaimedBackfillHold, claimedSectionId, selectedSectionId } = data;
  if (!hold || !isClaimedBackfillHold || claimedSectionId !== selectedSectionId) return null;
  return { time: hold.startTime, available: true };
}

/** The day's times with the guest's held one among them: their own hold keeps it off the server's list. */
function withHeldSlot(listing: SlotListing, held: TimeSlot | null): SlotListing {
  if (!held || listing.slots.some((slot) => isSameInstant(slot.time, held.time))) return listing;
  const slots = [...listing.slots, held].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  return { ...listing, slots };
}

export function useBookingFlow({
  api,
  venueSlug,
  stripePublishableKey,
  onHoldChange,
  venuePhone,
  venueTimezone,
  maxDate,
  memberLeadDays = 0,
  initialDraft,
  prefill,
  waitlistClaimToken,
  bookingSource,
  slotAlertClaimToken,
  claimedSlotAlert,
  initialVenueConfig,
}: UseBookingFlowDeps): BookingFlowResult {
  const [flowState, dispatch] = useReducer(
    reducer,
    { venueTimezone, initialDraft },
    createInitialState
  );
  const { venueConfig } = flowState.data;
  const advanceDays = venueConfig?.settings.maxAdvanceBooking;
  const bookableThrough =
    maxDate ??
    (advanceDays === undefined
      ? undefined
      : addDays(
          venueDate(new Date(), venueTimezone ?? venueConfig?.ianaTimezone),
          advanceDays + memberLeadDays
        ));
  // The i18n instance is stable, so callbacks reading it don't churn on a
  // language switch; each message is resolved in the locale active when it fires.
  const { i18n } = useTranslation();
  // Bumped when the guest leaves the confirmation for a new booking, so a
  // manage-token refetch that resolves afterwards cannot restore it.
  const refreshGenerationRef = useRef(0);
  // Bumped on every slot fetch so rapid section switches never paint stale times.
  const slotsGenerationRef = useRef(0);
  // Bumped whenever overflow results are invalidated so stale sibling slots never appear.
  const overflowGenerationRef = useRef(0);
  const tableChoiceGenerationRef = useRef(0);
  const confirmInFlightRef = useRef<string | null>(null);
  const paymentConfirmInFlightRef = useRef<string | null>(null);
  const flowRef = useRef(flowState);
  useLayoutEffect(() => {
    flowRef.current = flowState;
  }, [flowState]);

  // Ref pattern (see hospitality app conventions) — onHoldChange is commonly
  // passed as a fresh inline arrow on every render; reading it through a ref
  // keeps the notify-effect below from re-firing on unrelated re-renders.
  const onHoldChangeRef = useRef(onHoldChange);
  useEffect(() => {
    onHoldChangeRef.current = onHoldChange;
  }, [onHoldChange]);

  const setSelectedDate = useCallback((date: string | null) => {
    dispatch({ type: "SET_DATE", date });
  }, []);

  const setSelectedEndDate = useCallback((date: string | null) => {
    dispatch({ type: "SET_END_DATE", date });
  }, []);

  const setPartySize = useCallback((size: number) => {
    dispatch({ type: "SET_PARTY_SIZE", size });
  }, []);

  const setPreferredTime = useCallback((time: string | null) => {
    dispatch({ type: "SET_PREFERRED_TIME", time });
  }, []);

  const setAcceptableWindowMinutes = useCallback((minutes: number) => {
    dispatch({ type: "SET_ACCEPTABLE_WINDOW_MINUTES", minutes });
  }, []);

  // Fetch available time slots for the currently selected date/party size.
  // Owned here (not the component) so it can be driven headlessly and reused
  // by both goToTimeSlot and the hold-expiry timer below.
  // Slots come from the slug-scoped public route: the widget's api client is
  // tokenless, so the staff /api/v1/availability route would 401 every guest.
  // goToTimeSlot reports the missing-slug dead end before calling this, so the
  // slug guard is just for the type.
  const fetchSlots = useCallback(
    async (sectionIdOverride?: string | null): Promise<SlotListing> => {
      if (!flowState.data.selectedDate || !venueSlug) return { slots: [] };
      const sectionId =
        sectionIdOverride !== undefined
          ? sectionIdOverride
          : flowRef.current.data.selectedSectionId;
      const { preferredTime, acceptableWindowMinutes } = flowRef.current.data;
      const response = await api.availability.getPublicAvailability(venueSlug, {
        date: flowState.data.selectedDate,
        partySize: flowState.data.partySize,
        ...(sectionId ? { sectionId } : {}),
        ...(preferredTime ? { time: preferredTime, windowMinutes: acceptableWindowMinutes } : {}),
      });
      return {
        slots: [...response.data, ...(response.offers ?? [])].filter((slot) => slot.available),
        closure: response.closure,
        bookingPaused: response.bookingPaused,
        waitlistTimes: response.waitlistTimes,
        waitlistPaused: response.waitlistPaused,
      };
    },
    [api, venueSlug, flowState.data.selectedDate, flowState.data.partySize]
  );

  const loadOverflowIfSoldOut = useCallback(
    (
      listing: SlotListing,
      params: {
        date: string;
        partySize: number;
        sectionId: string | null;
        preferredTime: string | null;
      }
    ) => {
      const generation = ++overflowGenerationRef.current;
      const shouldFetch =
        Boolean(venueSlug) &&
        listing.slots.length === 0 &&
        !claimedSlot(flowRef.current.data) &&
        !listing.closure &&
        !listing.bookingPaused &&
        params.sectionId === null &&
        typeof api.availability.getOverflowAvailability === "function";

      if (!shouldFetch || !venueSlug) {
        dispatch({ type: "SET_OVERFLOW_SIBLINGS", siblings: [] });
        return;
      }

      try {
        Promise.resolve(
          api.availability.getOverflowAvailability(venueSlug, {
            date: params.date,
            partySize: params.partySize,
            preferredTime: params.preferredTime ?? DEFAULT_OVERFLOW_PREFERRED_TIME,
          })
        )
          .then((response) => {
            if (overflowGenerationRef.current !== generation) return;
            dispatch({ type: "SET_OVERFLOW_SIBLINGS", siblings: response?.siblings ?? [] });
          })
          .catch(() => {
            // Degrade silently so Waitlist / Slot Alert UI stays intact (#13702).
            if (overflowGenerationRef.current !== generation) return;
            dispatch({ type: "SET_OVERFLOW_SIBLINGS", siblings: [] });
          });
      } catch {
        // Degrade silently if the transport throws synchronously (#13702).
        if (overflowGenerationRef.current !== generation) return;
        dispatch({ type: "SET_OVERFLOW_SIBLINGS", siblings: [] });
      }
    },
    [api, venueSlug]
  );

  const setSelectedSectionId = useCallback(
    (sectionId: string | null) => {
      const shouldReload =
        flowRef.current.step === "time-slot" && Boolean(venueSlug && flowState.data.selectedDate);
      overflowGenerationRef.current += 1;
      dispatch({ type: "SET_SECTION", sectionId, reloadSlots: shouldReload });
      if (!shouldReload || !flowState.data.selectedDate) return;
      const date = flowState.data.selectedDate;
      const partySize = flowState.data.partySize;
      const generation = ++slotsGenerationRef.current;
      fetchSlots(sectionId)
        .then((listing) => {
          if (slotsGenerationRef.current !== generation) return;
          dispatch({ type: "SET_SLOTS", listing });
          loadOverflowIfSoldOut(listing, {
            date,
            partySize,
            sectionId,
            preferredTime: flowRef.current.data.preferredTime,
          });
        })
        .catch((err: unknown) => {
          if (slotsGenerationRef.current !== generation) return;
          dispatch({ type: "SET_SLOTS_ERROR", error: describeGuestApiError(err, i18n.t).detail });
        });
    },
    [
      venueSlug,
      flowState.data.selectedDate,
      flowState.data.partySize,
      fetchSlots,
      loadOverflowIfSoldOut,
      i18n,
    ]
  );

  // Release a hold by ID — errors are ignored, the hold expires anyway.
  // Goes through the slug-scoped public route (#4487); a hold can only exist
  // when venueSlug is set, so the guard is just for the type.
  const releaseHold = useCallback(
    async (holdId: string) => {
      if (!venueSlug) return;
      try {
        await api.holds.releaseForVenue(venueSlug, holdId);
      } catch {
        // Ignore — hold expires anyway
      }
    },
    [api, venueSlug]
  );

  // Fetch the venue's public deposit config once, when venueSlug is present.
  // Owned here (not the component) so it's exercisable headlessly.
  useEffect(() => {
    if (!venueSlug) return;

    const applyVenueConfig = (venueConfig: PublicVenueConfig) => {
      dispatch({ type: "SET_VENUE_CONFIG", config: venueConfig });
      if (venueConfig.deposit.amountCents != null) {
        const config: DepositConfig = {
          enabled: venueConfig.deposit.enabled,
          depositType: venueConfig.deposit.depositType ?? "flat",
          amountCents: venueConfig.deposit.amountCents,
          currency: venueConfig.currencyCode.toLowerCase(),
          freeCancellationHours: venueConfig.deposit.freeCancellationHours,
          lateCancellationFeePercent: venueConfig.deposit.lateCancellationFeePercent,
          noShowFeePercent: venueConfig.deposit.noShowFeePercent,
        };
        dispatch({
          type: "SET_DEPOSIT_CONFIG",
          config,
          depositRequired: provisionalDepositRequired(config, venueSlug, stripePublishableKey),
        });
      }
    };

    if (initialVenueConfig) {
      applyVenueConfig(initialVenueConfig);
      return;
    }

    const fetchDepositConfig = async () => {
      try {
        const venueConfig = await api.venues.getPublicConfig(venueSlug);
        applyVenueConfig(venueConfig);
      } catch {
        // Non-fatal — proceed without deposit
        dispatch({ type: "VENUE_CONFIG_FAILED" });
      }
    };

    void fetchDepositConfig();
  }, [venueSlug, stripePublishableKey, api, initialVenueConfig]);

  // Fetch guest-selectable sections once when venueSlug is present (#10485).
  // Non-fatal: a failure leaves the selector hidden ("Any section").
  useEffect(() => {
    if (!venueSlug || typeof api.availability.getPublicSections !== "function") return;
    let cancelled = false;
    api.availability
      .getPublicSections(venueSlug)
      .then((sections) => {
        if (!cancelled) dispatch({ type: "SET_PUBLIC_SECTIONS", sections });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, venueSlug]);

  // Closed dates for the booking window, fetched once so the calendar can
  // disable and name them before a guest picks one. A failure is non-fatal:
  // `closedDatesLoaded` stays false, so the calendar keeps disabling the
  // venue's weekly closed days (#9949), and the per-date listing still
  // reports a closure when a date is opened. It asks for the whole lookahead at
  // once, without waiting for the venue config: the server clamps the range to
  // the booking window (widened for a verified member's token), so the dates
  // past it are never computed, and the calendar disables them itself (#10120).
  useEffect(() => {
    if (!venueSlug) return;
    const from = venueDate(new Date(), venueTimezone);
    const to = addDays(from, CLOSED_DATES_LOOKAHEAD_DAYS);
    let cancelled = false;
    dispatch({ type: "CLOSED_DATES_REQUESTED" });
    api.availability
      .getClosedDates(venueSlug, { from, to })
      .then((dates) => {
        if (cancelled) return;
        dispatch({
          type: "SET_CLOSED_DATES",
          closures: Object.fromEntries(
            dates.map(({ date, closure }) => [date, ownMessage(closure)])
          ),
          through: to,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, venueSlug, venueTimezone]);

  const loadDaySlots = useCallback(() => {
    const generation = ++slotsGenerationRef.current;
    overflowGenerationRef.current += 1;
    const date = flowState.data.selectedDate;
    const partySize = flowState.data.partySize;
    fetchSlots()
      .then((listing) => {
        if (slotsGenerationRef.current !== generation) return;
        dispatch({ type: "SET_SLOTS", listing });
        if (date) {
          loadOverflowIfSoldOut(listing, {
            date,
            partySize,
            sectionId: flowRef.current.data.selectedSectionId,
            preferredTime: flowRef.current.data.preferredTime,
          });
        }
      })
      .catch((err: unknown) => {
        if (slotsGenerationRef.current !== generation) return;
        dispatch({ type: "SET_SLOTS_ERROR", error: describeGuestApiError(err, i18n.t).detail });
      });
  }, [
    flowState.data.selectedDate,
    flowState.data.partySize,
    fetchSlots,
    loadOverflowIfSoldOut,
    i18n,
  ]);

  const goToTimeSlot = useCallback(() => {
    confirmInFlightRef.current = null;
    tableChoiceGenerationRef.current += 1;
    const holdId = flowState.data.hold?.id;
    // Do not release a pre-held claimed backfill hold if the guest steps back;
    // it remains bound to their 15-minute claim window until confirmed or expired (#12877).
    if (holdId && !flowState.data.isClaimedBackfillHold) {
      void releaseHold(holdId);
    }
    dispatch({
      type: "GO_TO_TIME_SLOT",
      depositRequired: provisionalDepositRequired(
        flowState.data.depositConfig,
        venueSlug,
        stripePublishableKey
      ),
    });
    if (!venueSlug) {
      dispatch({ type: "SET_SLOTS_ERROR", error: i18n.t("bookingWidget.errors.missingVenueSlug") });
      return;
    }
    loadDaySlots();
  }, [
    flowState.data.hold,
    flowState.data.isClaimedBackfillHold,
    flowState.data.depositConfig,
    releaseHold,
    loadDaySlots,
    venueSlug,
    stripePublishableKey,
    i18n,
  ]);

  const appliedPrefillRef = useRef<string | null>(null);
  useEffect(() => {
    if (!prefill || appliedPrefillRef.current === prefill.key) return;
    if (flowRef.current.data.isClaimedBackfillHold) return;
    appliedPrefillRef.current = prefill.key;
    // A hold or confirmation still on its way belongs to the time being replaced.
    confirmInFlightRef.current = null;
    tableChoiceGenerationRef.current += 1;
    const holdId = flowRef.current.data.hold?.id;
    if (holdId && !flowRef.current.data.isClaimedBackfillHold) {
      void releaseHold(holdId);
    }
    dispatch({ type: "SET_DATE", date: prefill.date });
    dispatch({ type: "SET_PARTY_SIZE", size: prefill.partySize });
    const sectionId = prefill.sectionId ?? null;
    dispatch({ type: "SET_SECTION", sectionId, reloadSlots: false });
    dispatch({
      type: "GO_TO_TIME_SLOT",
      depositRequired: provisionalDepositRequired(
        flowRef.current.data.depositConfig,
        venueSlug,
        stripePublishableKey
      ),
    });
    if (!venueSlug) return;
    const generation = ++slotsGenerationRef.current;
    overflowGenerationRef.current += 1;
    api.availability
      .getPublicAvailability(venueSlug, {
        date: prefill.date,
        partySize: prefill.partySize,
        ...(sectionId ? { sectionId } : {}),
      })
      .then((response) => {
        if (slotsGenerationRef.current !== generation) return;
        const slots = [...response.data, ...(response.offers ?? [])].filter(
          (slot) => slot.available
        );
        const listing: SlotListing = {
          slots,
          closure: response.closure,
          bookingPaused: response.bookingPaused,
          waitlistTimes: response.waitlistTimes,
          waitlistPaused: response.waitlistPaused,
        };
        dispatch({
          type: "SET_SLOTS",
          listing,
        });
        loadOverflowIfSoldOut(listing, {
          date: prefill.date,
          partySize: prefill.partySize,
          sectionId,
          preferredTime: flowRef.current.data.preferredTime,
        });
        if (prefill.timeSlot) {
          const target = prefill.timeSlot;
          const targetTime = /^\d{2}:\d{2}$/.test(target)
            ? target
            : (/T(\d{2}:\d{2})/.exec(target)?.[1] ?? null);
          const effectiveTz = venueTimezone ?? flowRef.current.data.venueConfig?.ianaTimezone;
          const formatWallHHMM = (iso: string): string => {
            const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
            const isInstant = hasOffset && !Number.isNaN(Date.parse(iso));
            if (isInstant && resolveTimeZone(effectiveTz)) {
              return wallTimeInputValue(iso, effectiveTz);
            }
            return /T(\d{2}:\d{2})/.exec(iso)?.[1] ?? iso.slice(0, 5);
          };
          const matched =
            slots.find((slot) => slot.time === target) ??
            (targetTime
              ? slots.find((slot) => formatWallHHMM(slot.time) === targetTime)
              : undefined);
          if (matched) dispatch({ type: "SELECT_SLOT", slot: matched });
        }
      })
      .catch((err: unknown) => {
        if (slotsGenerationRef.current !== generation) return;
        dispatch({ type: "SET_SLOTS_ERROR", error: describeGuestApiError(err, i18n.t).detail });
      });
  }, [
    prefill,
    api,
    venueSlug,
    venueTimezone,
    stripePublishableKey,
    releaseHold,
    loadOverflowIfSoldOut,
    i18n,
  ]);

  const goToDateParty = useCallback(() => {
    confirmInFlightRef.current = null;
    slotsGenerationRef.current += 1;
    overflowGenerationRef.current += 1;
    tableChoiceGenerationRef.current += 1;
    const holdId = flowState.data.hold?.id;
    if (holdId && !flowState.data.isClaimedBackfillHold) {
      void releaseHold(holdId);
    }
    dispatch({
      type: "GO_TO_DATE_PARTY",
      depositRequired: provisionalDepositRequired(
        flowState.data.depositConfig,
        venueSlug,
        stripePublishableKey
      ),
    });
  }, [
    flowState.data.hold,
    flowState.data.isClaimedBackfillHold,
    flowState.data.depositConfig,
    releaseHold,
    venueSlug,
    stripePublishableKey,
  ]);

  const goToPayment = useCallback(() => {
    dispatch({
      type: "GO_TO_PAYMENT",
      serverRequiresBaseDeposit: flowState.data.serverRequiresBaseDeposit,
    });
  }, [flowState.data.serverRequiresBaseDeposit]);

  const goToTimeSlotKeepingClaimHold = useCallback(() => {
    dispatch({
      type: "GO_TO_TIME_SLOT_KEEP_CLAIM_HOLD",
      depositRequired: provisionalDepositRequired(
        flowState.data.depositConfig,
        venueSlug,
        stripePublishableKey
      ),
    });
    loadDaySlots();
  }, [flowState.data.depositConfig, loadDaySlots, venueSlug, stripePublishableKey]);

  const reopenTableChoice = useCallback(
    (slot: TimeSlot, tables: PublicTableMapTable[]) => {
      const holdId = flowState.data.hold?.id;
      if (holdId && !flowState.data.isClaimedBackfillHold) {
        void releaseHold(holdId);
      }
      dispatch({
        type: "REOPEN_TABLE_CHOICE",
        slot,
        tables,
        depositRequired: provisionalDepositRequired(
          flowState.data.depositConfig,
          venueSlug,
          stripePublishableKey
        ),
      });
    },
    [
      flowState.data.hold,
      flowState.data.isClaimedBackfillHold,
      flowState.data.depositConfig,
      releaseHold,
      venueSlug,
      stripePublishableKey,
    ]
  );

  const goToGuestDetails = useCallback(() => {
    dispatch({
      type: "GO_TO_GUEST_DETAILS",
      depositRequired: provisionalDepositRequired(
        flowState.data.depositConfig,
        venueSlug,
        stripePublishableKey,
        flowState.data.selectedTableUpgradeFeeCents
      ),
    });
  }, [
    flowState.data.depositConfig,
    flowState.data.selectedTableUpgradeFeeCents,
    venueSlug,
    stripePublishableKey,
  ]);

  const setPaymentIntentSecret = useCallback(
    (
      holdId: string,
      clientSecret: string,
      intentType?: DepositIntentType,
      amountCents?: number
    ) => {
      dispatch({
        type: "SET_PAYMENT_INTENT_SECRET",
        holdId,
        clientSecret,
        intentType,
        amountCents,
      });
    },
    []
  );

  /** The venue's free tables that fit the party for `slot`; null when the step should be skipped. */
  const fetchTableChoices = useCallback(
    async (slot: TimeSlot): Promise<PublicTableMapTable[] | null> => {
      if (!venueSlug || !flowState.data.selectedDate) return null;
      try {
        const map = await api.availability.getPublicTableMap(venueSlug, {
          date: flowState.data.selectedDate,
          time: slot.time,
          partySize: flowState.data.partySize,
        });
        return map.enabled ? map.tables : null;
      } catch {
        // A failed map request never blocks booking: fall back to any table.
        return null;
      }
    },
    [api, venueSlug, flowState.data.selectedDate, flowState.data.partySize]
  );

  const holdSlot = useCallback(
    async (
      slot: TimeSlot,
      tableId?: string,
      upgradeFeeCents: number | null = null
    ): Promise<boolean> => {
      if (!flowState.data.selectedDate) return false;
      const generation = tableChoiceGenerationRef.current;
      dispatch({ type: "HOLD_START", slot });
      if (!venueSlug) {
        dispatch({ type: "HOLD_ERROR", error: i18n.t("bookingWidget.errors.missingVenueSlug") });
        return false;
      }
      try {
        // Slug-scoped public route (#4487): the server resolves the venue from
        // the slug and derives the hold's end time and duration from the
        // venue's own settings, so neither is sent from here.
        const sectionId = flowRef.current.data.selectedSectionId;
        const { hold } = await api.holds.createForVenue(venueSlug, {
          date: flowState.data.selectedDate,
          startTime: slot.time,
          ...(slot.experience
            ? { experienceId: slot.experience.id, acceptedDeparture: slot.experience.end }
            : {}),
          partySize: flowState.data.partySize,
          ...(tableId ? { tableId } : {}),
          ...(sectionId ? { sectionId } : {}),
        });
        if (tableChoiceGenerationRef.current !== generation) {
          void releaseHold(hold.id);
          return false;
        }
        const depositRequired = provisionalDepositRequired(
          flowRef.current.data.depositConfig,
          venueSlug,
          stripePublishableKey,
          upgradeFeeCents
        );
        dispatch({ type: "HOLD_SUCCESS", hold, slot, upgradeFeeCents, depositRequired });
        return true;
      } catch (err) {
        if (tableChoiceGenerationRef.current !== generation) return false;
        if (tableId && err instanceof ApiClientError && err.statusCode === 409) {
          // Someone took that table first: refresh the map and let the guest pick again.
          const tables = await fetchTableChoices(slot);
          if (tableChoiceGenerationRef.current !== generation) return false;
          if (tables) {
            dispatch({ type: "TABLE_CHOICE_OPEN", slot, tables, lostRace: true });
            return true;
          }
        }
        dispatch({ type: "HOLD_ERROR", error: describeGuestApiError(err, i18n.t).detail });
        return false;
      }
    },
    [
      api,
      venueSlug,
      stripePublishableKey,
      flowState.data.selectedDate,
      flowState.data.partySize,
      i18n,
      fetchTableChoices,
      releaseHold,
    ]
  );

  const selectSlotAndHold = useCallback(
    async (slot: TimeSlot): Promise<boolean> => {
      if (!flowState.data.selectedDate) return false;
      const held = claimedSlot(flowState.data);
      if (held && !slot.experience && isSameInstant(slot.time, held.time)) {
        dispatch({ type: "SELECT_SLOT", slot: held });
        goToGuestDetails();
        return true;
      }
      const generation = ++tableChoiceGenerationRef.current;
      dispatch({ type: "HOLD_START", slot });
      if (slot.experience) return holdSlot(slot);
      const tables = await fetchTableChoices(slot);
      if (tableChoiceGenerationRef.current !== generation) return false;
      if (tables?.some((table) => table.available)) {
        dispatch({ type: "TABLE_CHOICE_OPEN", slot, tables, lostRace: false });
        return true;
      }
      return holdSlot(slot);
    },
    [flowState.data, goToGuestDetails, fetchTableChoices, holdSlot]
  );

  const chooseTable = useCallback(
    async (tableId: string | null): Promise<void> => {
      const choice = flowState.data.tableChoice;
      if (!choice) return;
      tableChoiceGenerationRef.current += 1;
      const chosen = tableId ? choice.tables.find((table) => table.id === tableId) : undefined;
      const upgradeFeeCents =
        chosen?.upgradeFeeCents && chosen.upgradeFeeCents > 0 ? chosen.upgradeFeeCents : null;
      await holdSlot(choice.slot, tableId ?? undefined, upgradeFeeCents);
    },
    [flowState.data.tableChoice, holdSlot]
  );

  /** The hold ran out while the guest was deciding or paying: end the flow, show fresh times. */
  const endExpiredHold = useCallback(() => {
    confirmInFlightRef.current = null;
    paymentConfirmInFlightRef.current = null;
    const generation = ++slotsGenerationRef.current;
    overflowGenerationRef.current += 1;
    const date = flowState.data.selectedDate;
    const partySize = flowState.data.partySize;
    dispatch({ type: "EXPIRE_HOLD", error: i18n.t("bookingWidget.errors.holdExpired") });
    fetchSlots()
      .then((listing) => {
        if (slotsGenerationRef.current !== generation) return;
        dispatch({ type: "SET_SLOTS", listing });
        if (date) {
          loadOverflowIfSoldOut(listing, {
            date,
            partySize,
            sectionId: flowRef.current.data.selectedSectionId,
            preferredTime: flowRef.current.data.preferredTime,
          });
        }
      })
      .catch(() => {
        if (slotsGenerationRef.current !== generation) return;
        dispatch({ type: "SET_SLOTS_ERROR", error: i18n.t("bookingWidget.errors.reloadFailed") });
      });
  }, [
    fetchSlots,
    loadOverflowIfSoldOut,
    flowState.data.selectedDate,
    flowState.data.partySize,
    i18n,
  ]);

  const confirmReservation = useCallback(
    async (details: GuestDetails): Promise<void> => {
      // A hold can only exist when venueSlug is set (selectSlotAndHold refuses
      // otherwise), so the slug guard here is just for the type.
      if (!flowState.data.hold || !venueSlug) return;
      const holdId = flowState.data.hold.id;

      // Payment comes before confirmation (ADR-040). When the venue's own policy already says a
      // deposit is due (or a paid table upgrade was chosen), take it on the hold: nothing is
      // confirmed until it is authorised.
      if (flowState.data.depositRequired) {
        dispatch({ type: "SET_GUEST_DETAILS", details });
        dispatch({ type: "GO_TO_PAYMENT", serverRequiresBaseDeposit: false });
        return;
      }

      if (confirmInFlightRef.current === holdId) return;
      confirmInFlightRef.current = holdId;

      dispatch({ type: "CONFIRM_START" });
      try {
        const { reservation, manageToken } = await api.holds.confirmForVenue(
          venueSlug,
          holdId,
          confirmBody(details, i18n.language, bookingSource)
        );
        if (flowRef.current.data.hold?.id !== holdId) return;
        dispatch({
          type: "CONFIRM_SUCCESS_NO_DEPOSIT",
          reservation,
          manageToken: manageToken ?? null,
        });
      } catch (err) {
        if (flowRef.current.data.hold?.id !== holdId) return;
        // The server's verdict, from the contact just submitted (a guest the venue requires a
        // deposit from included): 402 says a deposit is owed and not yet authorised.
        if (err instanceof ApiClientError && err.statusCode === 402) {
          const canPay =
            effectiveDepositPolicy({
              depositConfig: flowState.data.depositConfig,
              venueSlug,
              stripePublishableKey,
              serverRequiresDeposit: true,
              tableUpgradeFeeCents: flowState.data.selectedTableUpgradeFeeCents,
              partySize: flowState.data.partySize,
              currency: flowState.data.venueConfig?.currencyCode,
            }) !== null;
          if (!canPay) {
            // Owed but payments are not set up for this widget: refuse online, offer the phone.
            dispatch({
              type: "CONFIRM_ERROR",
              error: venuePhone
                ? i18n.t("bookingWidget.errors.paymentUnavailableCall", { phone: venuePhone })
                : i18n.t("bookingWidget.errors.paymentUnavailable"),
            });
            return;
          }
          dispatch({ type: "SET_GUEST_DETAILS", details });
          dispatch({ type: "GO_TO_PAYMENT", serverRequiresBaseDeposit: true });
          return;
        }
        const closure = outsideAvailabilityMessage(err, i18n.t);
        if (closure === null) {
          dispatch({ type: "CONFIRM_ERROR", error: describeGuestApiError(err, i18n.t).detail });
          return;
        }
        // A closure saved after the hold was made (ux.md F9.5): the hold is dead, so release it
        // and show what is still open that day.
        const generation = ++slotsGenerationRef.current;
        void releaseHold(holdId);
        dispatch({ type: "CLOSED_MID_BOOKING", message: closure });
        fetchSlots()
          .then((listing) => {
            if (slotsGenerationRef.current !== generation) return;
            dispatch({ type: "SET_SLOTS", listing });
          })
          .catch(() => {
            if (slotsGenerationRef.current !== generation) return;
            dispatch({
              type: "SET_SLOTS_ERROR",
              error: i18n.t("bookingWidget.errors.reloadFailed"),
            });
          });
      } finally {
        if (confirmInFlightRef.current === holdId) {
          confirmInFlightRef.current = null;
        }
      }
    },
    [
      api,
      releaseHold,
      fetchSlots,
      i18n,
      flowState.data.hold,
      flowState.data.depositConfig,
      flowState.data.depositRequired,
      flowState.data.selectedTableUpgradeFeeCents,
      flowState.data.partySize,
      flowState.data.venueConfig?.currencyCode,
      venueSlug,
      stripePublishableKey,
      venuePhone,
      bookingSource,
    ]
  );

  const handleHoldExtended = useCallback((expiresAt: string) => {
    dispatch({ type: "HOLD_EXTENDED", expiresAt });
  }, []);

  // The card is authorised (ADR-040): confirm the held booking. Stripe answers the guest's browser
  // before its webhook marks the deposit held, so a 402 right after paying is retried briefly.
  const handleDepositSuccess = useCallback(
    async (paymentIntentId: string): Promise<void> => {
      const { hold, guestDetails: details } = flowRef.current.data;
      if (!hold || !venueSlug) return;
      if (paymentConfirmInFlightRef.current === hold.id) return;
      paymentConfirmInFlightRef.current = hold.id;

      dispatch({ type: "CONFIRM_START" });
      try {
        for (const delayMs of PAYMENT_CONFIRM_DELAYS_MS) {
          if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
          if (
            paymentConfirmInFlightRef.current !== hold.id ||
            flowRef.current.data.hold?.id !== hold.id
          ) {
            return;
          }
          try {
            const { reservation, manageToken } = await api.holds.confirmForVenue(
              venueSlug,
              hold.id,
              confirmBody(details, i18n.language, bookingSource)
            );
            if (flowRef.current.data.hold?.id !== hold.id) return;
            dispatch({
              type: "PAID_CONFIRM_SUCCESS",
              reservation,
              manageToken: manageToken ?? null,
              paymentIntentId,
            });
            return;
          } catch (err) {
            if (flowRef.current.data.hold?.id !== hold.id) return;
            if (err instanceof ApiClientError && err.statusCode === 402) continue;
            if (err instanceof ApiClientError && err.statusCode === 410) {
              // The hold ran out before the booking could confirm: the server voided the payment.
              endExpiredHold();
              return;
            }
            dispatch({ type: "CONFIRM_ERROR", error: describeGuestApiError(err, i18n.t).detail });
            return;
          }
        }
        if (flowRef.current.data.hold?.id !== hold.id) return;
        dispatch({
          type: "CONFIRM_ERROR",
          error: i18n.t("bookingWidget.errors.paymentNotConfirmed"),
        });
      } finally {
        if (paymentConfirmInFlightRef.current === hold.id) {
          paymentConfirmInFlightRef.current = null;
        }
      }
    },
    [api, venueSlug, i18n, endExpiredHold, bookingSource]
  );

  const resetFlow = useCallback(() => {
    confirmInFlightRef.current = null;
    paymentConfirmInFlightRef.current = null;
    slotsGenerationRef.current += 1;
    overflowGenerationRef.current += 1;
    tableChoiceGenerationRef.current += 1;
    // A refetch started by Back must not paint over a booking the guest already restarted.
    refreshGenerationRef.current += 1;
    dispatch({
      type: "RESET",
      selectedDate: venueDate(new Date(), venueTimezone),
      depositRequired: provisionalDepositRequired(
        flowState.data.depositConfig,
        venueSlug,
        stripePublishableKey
      ),
    });
  }, [venueTimezone, flowState.data.depositConfig, venueSlug, stripePublishableKey]);

  const goToWaitlistJoin = useCallback(() => {
    dispatch({ type: "GO_TO_WAITLIST_JOIN" });
  }, []);

  const handleWaitlistJoined = useCallback((result: WaitlistResult) => {
    dispatch({ type: "WAITLIST_JOINED", result });
  }, []);

  const goToTimeWaitlistJoin = useCallback((slot: TimeWaitlistEligibleSlot) => {
    dispatch({ type: "GO_TO_TIME_WAITLIST_JOIN", slot });
  }, []);

  const handleTimeWaitlistJoined = useCallback((result: TimeWaitlistJoinResult) => {
    dispatch({ type: "TIME_WAITLIST_JOINED", result });
  }, []);

  /** The waitlist offer this page claimed: from its own link, or from the status step. */
  const claimedWaitlistTokenRef = useRef<string | null>(null);
  const claimTimeWaitlist = useCallback(
    async (claimToken: string): Promise<void> => {
      if (!venueSlug) {
        dispatch({ type: "TIME_WAITLIST_CLAIM_ERROR", error: MISSING_VENUE_SLUG_ERROR });
        return;
      }
      dispatch({ type: "TIME_WAITLIST_CLAIM_START" });
      try {
        const { hold, sessionId } = await api.publicVenue.claimTimeWaitlist(venueSlug, claimToken);
        api.holds.setSessionId?.(sessionId);
        // Saved here, not only for the page's own link: an offer claimed from the status step has a
        // texted link too, and that link has to find the hold (#14290).
        saveClaimedHold(claimToken, hold);
        claimedWaitlistTokenRef.current = claimToken;
        dispatch({
          type: "TIME_WAITLIST_CLAIM_SUCCESS",
          hold,
          slot: { time: hold.startTime, available: true },
        });
      } catch (err) {
        dispatch({
          type: "TIME_WAITLIST_CLAIM_ERROR",
          error: describeOfferRefusal(err, i18n.t),
        });
      }
    },
    [api, venueSlug, i18n]
  );

  // Claim a `?waitlistClaim=` token from an SMS offer link once on arrival.
  const claimedTokenRef = useRef<string | null>(null);
  useEffect(() => {
    if (!waitlistClaimToken || !venueSlug) return;
    if (claimedTokenRef.current === waitlistClaimToken) return;
    claimedTokenRef.current = waitlistClaimToken;
    const held = loadClaimedHold(waitlistClaimToken);
    if (held) {
      api.holds.setSessionId?.(held.sessionId);
      dispatch({
        type: "TIME_WAITLIST_CLAIM_SUCCESS",
        hold: held,
        slot: { time: held.startTime, available: true },
      });
      return;
    }
    void claimTimeWaitlist(waitlistClaimToken);
  }, [waitlistClaimToken, venueSlug, claimTimeWaitlist, api]);

  const goToSlotAlertJoin = useCallback(() => {
    dispatch({ type: "GO_TO_SLOT_ALERT_JOIN" });
  }, []);

  const handleSlotAlertCreated = useCallback((result: SlotAlertResponse) => {
    dispatch({ type: "SLOT_ALERT_CREATED", result });
  }, []);

  // Hydrate an already-claimed slot alert handed off from ManageSlotAlertPage (#13122)
  // without re-calling the non-idempotent claim endpoint.
  const hydratedClaimAlertIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!claimedSlotAlert) return;
    if (hydratedClaimAlertIdRef.current === claimedSlotAlert.alertId) return;
    hydratedClaimAlertIdRef.current = claimedSlotAlert.alertId;
    api.holds.setSessionId?.(claimedSlotAlert.sessionId);
    dispatch({
      type: "SLOT_ALERT_CLAIM_SUCCESS",
      hold: claimedSlotAlert.hold,
      slot: { time: claimedSlotAlert.hold.startTime, available: true },
      expiresAt: claimedSlotAlert.expiresAt,
    });
  }, [claimedSlotAlert, api]);

  // Hydrate a `?claim=` token from a cancellation backfill alert link once on arrival (#12877).
  const hydratedClaimTokenRef = useRef<string | null>(null);
  useEffect(() => {
    if (claimedSlotAlert || !slotAlertClaimToken || !venueSlug) return;
    if (hydratedClaimTokenRef.current === slotAlertClaimToken) return;
    hydratedClaimTokenRef.current = slotAlertClaimToken;
    const held = loadClaimedHold(slotAlertClaimToken);
    if (held) {
      api.holds.setSessionId?.(held.sessionId);
      dispatch({
        type: "SLOT_ALERT_CLAIM_SUCCESS",
        hold: held,
        slot: { time: held.startTime, available: true },
        expiresAt: held.expiresAt,
      });
      return;
    }
    void api.publicVenue
      .claimSlotAlert(venueSlug, slotAlertClaimToken)
      .then((claim) => {
        api.holds.setSessionId?.(claim.sessionId);
        dispatch({
          type: "SLOT_ALERT_CLAIM_SUCCESS",
          hold: claim.hold,
          slot: { time: claim.hold.startTime, available: true },
          expiresAt: claim.expiresAt,
        });
      })
      .catch((err: unknown) => {
        const isExpiredOrGone =
          err instanceof ApiClientError &&
          (err.statusCode === 410 || err.statusCode === 404 || err.statusCode === 409);
        dispatch({
          type: "SLOT_ALERT_CLAIM_ERROR",
          error: isExpiredOrGone
            ? i18n.t("bookingWidget.slotAlert.claimExpiredBody")
            : describeGuestApiError(err, i18n.t).detail,
          expired: isExpiredOrGone,
        });
      });
  }, [claimedSlotAlert, slotAlertClaimToken, venueSlug, api, i18n]);

  // Keep the claimed hold for a refresh of the link. Stepping back keeps it too: the server still
  // holds the table. It goes once booked, refused or swapped for another time; one past its expiry
  // is never read back.
  const pageLinkToken = slotAlertClaimToken ?? waitlistClaimToken;
  const claimedHold = flowState.data.isClaimedBackfillHold ? flowState.data.hold : null;
  const claimEnded = Boolean(
    flowState.data.reservation ??
    flowState.data.closedMidBooking ??
    (flowState.data.isClaimedBackfillHold ? null : flowState.data.hold)
  );
  useEffect(() => {
    const claimLinkToken = claimedWaitlistTokenRef.current ?? pageLinkToken;
    if (!claimLinkToken) return;
    if (claimedHold) saveClaimedHold(claimLinkToken, claimedHold);
    else if (claimEnded) clearClaimedHold(claimLinkToken);
  }, [pageLinkToken, claimedHold, claimEnded]);

  const setGuestDetails = useCallback((details: GuestDetails) => {
    dispatch({ type: "SET_GUEST_DETAILS", details });
  }, []);

  // Hold-expiry timer — captured hold in closure; effect restarts on every
  // hold change. Owned here (not the component) so expiry + availability
  // reload are exercisable headlessly through this hook alone.
  useEffect(() => {
    if (!flowState.data.hold) return undefined;
    const capturedHold = flowState.data.hold;

    const interval = setInterval(() => {
      if (
        paymentConfirmInFlightRef.current !== capturedHold.id &&
        new Date() >= new Date(capturedHold.expiresAt)
      ) {
        endExpiredHold();
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [flowState.data.hold, endExpiredHold]);

  // Notifies onHoldChange whenever the "releasable" hold changes. The reducer
  // clears `data.hold` once it becomes a reservation, so any hold left is
  // still releasable — EXCEPT a pre-held cancellation backfill claim hold (#12877),
  // which must survive a mobile tab switch or page refresh for its 15-minute window.
  const activeHoldId = flowState.data.isClaimedBackfillHold
    ? null
    : (flowState.data.hold?.id ?? null);
  useEffect(() => {
    onHoldChangeRef.current?.(
      activeHoldId ? { holdId: activeHoldId, sessionId: api.holds.getSessionId() } : null
    );
  }, [activeHoldId, api]);

  // Confirmation never changes the URL, and Cancel Reservation leaves with a
  // full navigation. The back-forward cache then restores this document with
  // the reservation frozen at confirm time, so Back after a cancel or a time
  // change repaints the old CONFIRMED screen. pagehide marks that screen stale;
  // a persisted pageshow re-reads the manage-token view and replaces it. A
  // failed read, or a confirmation with no token to read, starts a fresh
  // booking instead of leaving the stale screen up.
  useEffect(() => {
    const freshBooking = () => {
      refreshGenerationRef.current += 1;
      const { data } = flowRef.current;
      dispatch({
        type: "RESET",
        selectedDate: venueDate(new Date(), venueTimezone),
        depositRequired: provisionalDepositRequired(
          data.depositConfig,
          venueSlug,
          stripePublishableKey
        ),
      });
    };

    const onPageHide = () => {
      if (flowRef.current.step !== "confirmation") return;
      if (!flowRef.current.data.manageToken) {
        freshBooking();
        return;
      }
      dispatch({ type: "CONFIRMATION_REVALIDATE_START" });
    };

    const onPageShow = (event: Event) => {
      const persisted = (event as PageTransitionEvent).persisted;
      if (!persisted) return;
      const { step, data } = flowRef.current;
      if (step !== "confirmation" || !data.manageToken) return;
      const token = data.manageToken;
      const generation = refreshGenerationRef.current;
      dispatch({ type: "CONFIRMATION_REVALIDATE_START" });
      void api.reservations.manageReservation(token).then(
        (fresh) => {
          if (refreshGenerationRef.current !== generation) return;
          dispatch({ type: "CONFIRMATION_REFRESHED", reservation: fresh.reservation });
        },
        () => {
          if (refreshGenerationRef.current !== generation) return;
          freshBooking();
        }
      );
    };

    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [api, venueSlug, venueTimezone, stripePublishableKey]);

  // Render-time derivation — single source of truth for the step set and
  // indicator. Both step sets share the same indices for every step before
  // "payment", so the index is always valid regardless of which set is active.
  const stepKeys = deriveStepKeys(flowState.data.depositRequired);
  const currentStepIndex = stepKeys.indexOf(flowState.step);

  return {
    state: flowState.step,
    data: flowState.data,
    stepKeys,
    currentStepIndex,
    bookableThrough,
    actions: {
      setSelectedDate,
      setSelectedEndDate,
      setPartySize,
      setPreferredTime,
      setAcceptableWindowMinutes,
      setSelectedSectionId,
      goToTimeSlot,
      goToDateParty,
      goToGuestDetails,
      goToPayment,
      reopenTableChoice,
      goToTimeSlotKeepingClaimHold,
      selectSlotAndHold,
      chooseTable,
      confirmReservation,
      handleDepositSuccess,
      handleHoldExtended,
      setPaymentIntentSecret,
      resetFlow,
      goToWaitlistJoin,
      handleWaitlistJoined,
      goToTimeWaitlistJoin,
      handleTimeWaitlistJoined,
      claimTimeWaitlist,
      goToSlotAlertJoin,
      handleSlotAlertCreated,
      setGuestDetails,
    },
  };
}
