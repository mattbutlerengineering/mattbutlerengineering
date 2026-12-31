import { z } from "zod";
import type {
  PaginatedResponse,
  Reservation,
  ReservationStatus,
  DepositStatus,
  VenueTheme,
  CreateReservationRequest,
  UpdateReservationRequest,
  WalkInRequest,
  AutopilotProposals,
  EndOfServiceSummary,
  LostDemand,
  DailyBookingMetricsBody,
  LostDemandWhatIf,
  ReservationTimeUpgradeAuthorization,
  TimeUpgradeAuthorizationView,
  CreateTimeUpgradeAuthorizationRequest,
  RevokeTimeUpgradeAuthorizationRequest,
  ManagedTimeUpgradeSummary,
  TimeUpgradeEligibility,
  GuestFeedbackContext,
  GuestFeedbackSubmit,
  GroupGuestConsentStatus,
} from "@mbe/types";
import {
  ReservationSchema,
  ReservationStatusSchema,
  VenueThemeSchema,
  ManageReservationLookupSchema,
  groupRecognitionEndpoints,
  timeUpgradeEndpoints,
  autopilotProposalsEndpoints,
  endOfServiceEndpoints,
  lostDemandEndpoints,
  bookingChannelEndpoints,
  publicFeedbackEndpoints,
  reservationsEndpoints,
  paginatedResponseSchema,
} from "@mbe/types";
import type { ApiClient, PerRequestOptions, QueryParams } from "./client.js";

export interface ListReservationsParams {
  page?: number;
  limit?: number;
  date?: string;
  status?: ReservationStatus;
  tableId?: string;
  venueId?: string;
  guestId?: string;
  /** Part of the name on the booking, in any case. */
  guestName?: string;
}

const reservationListSchema: z.ZodSchema<PaginatedResponse<Reservation>> =
  paginatedResponseSchema(ReservationSchema);

/**
 * Guest-facing reservation view returned by the public manage-token lookup.
 * Deliberately narrower than the full domain Reservation — the unauthenticated
 * endpoint withholds cancellation fields and guestPhone.
 */
export interface ManagedReservation {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  guestName: string | null;
  guestEmail: string | null;
  status: ReservationStatus;
  notes: string | null;
}

export interface ManagedReservationVenue {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
  /** Contact phone number shown to guests on the manage-reservation page (#4979). */
  phone?: string;
  /** Hours before start after which guests can no longer modify; null = venue default (#6907). */
  modificationCutoffHours?: number | null;
  /** Largest party-size change a guest may make; null = unlimited (#6907). */
  maxPartySizeChange?: number | null;
  /** Public postal address from the venue profile; absent when the venue has not set one. */
  address?: ManagedVenueAddress;
  /**
   * The venue's short note for tonight (≤200 chars). `null` when the venue has
   * none (the manage route always sends the key); absent from an older API.
   * Render as text only.
   */
  tonightNote?: string | null;
}

/** Postal address as the venue profile stores it (`VenueAddressSchema`). */
export interface ManagedVenueAddress {
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

/** A guest night-of signal: running late by a fixed number of minutes, or arrived. */
export type GuestSignal = { kind: "running-late"; minutes: 5 | 15 | 30 } | { kind: "arrived" };

/** Fields a guest may change through the manage token. */
export interface ManagedReservationChanges {
  date?: string;
  startTime?: string;
  endTime?: string;
  partySize?: number;
  specialRequests?: string;
}

/** One open time offered to a guest whose booking the venue cancelled. `id` is the slot's start instant. */
export interface ManagedRebookOffer {
  id: string;
  /** Service date the slot belongs to (differs from the local date for after-midnight times). */
  date: string;
  /** ISO instant the slot starts. */
  startTime: string;
}

/** Present only when a venue closure cancelled the booking. */
export interface ManagedVenueCancellation {
  refundStatus: "none" | "pending" | "done" | "failed";
  /** The service date (YYYY-MM-DD) the venue was closed; null when an older API did not send it. */
  closureDate: string | null;
  /** The venue's guest message for the closure; free text, render as text only. */
  closureMessage: string | null;
  /** Empty once rebooked, and where the new booking would need a deposit (the guest uses the full picker). */
  offers: ManagedRebookOffer[];
  /** Set once the guest has rebooked; `manageToken` opens the new reservation. */
  rebooked: { startTime: string; manageToken: string } | null;
}

/** The outcome of a one-tap rebook. */
export interface RebookedReservation {
  reservationId: string;
  startTime: string;
  manageToken: string;
}

/** Guest-safe deposit status returned by GET /public/v1/reservations/manage (#12872). */
export interface ManagedDeposit {
  status: DepositStatus;
  amountCents: number;
  currency: string;
  refundAmountCents?: number | null;
  /** Refunded after the deposit was applied; at the full amount, a cancel moves no money (#15360). */
  postCaptureRefundCents?: number | null;
  /** Set when the guest dined at an upgraded table: only this much was charged (#14805). */
  upgradeFeeChargedCents?: number | null;
}

export interface ManageReservationData {
  reservation: ManagedReservation;
  venue: ManagedReservationVenue | null;
  venueCancellation?: ManagedVenueCancellation | null;
  /** Guest-safe deposit status when the reservation has a deposit; absent from an older API. */
  deposit?: ManagedDeposit | null;
  /** The party is on record as seated, so cancelling costs no fee (#15086). */
  partyCame?: boolean;
  /** Latest guest-safe time-upgrade summary when applicable; absent from an older API. */
  timeUpgrade?: ManagedTimeUpgradeSummary | null;
  /** Server-evaluated eligibility for enrolling in a time upgrade (#13625). */
  timeUpgradeEligibility?: TimeUpgradeEligibility;
  /** Night-of signals this booking has already sent (caps: 3 late, 1 arrived); absent from an older API. */
  guestSignals?: { late: number; arrived: number };
}

const managedReservationSchema: z.ZodSchema<ManagedReservation> = z.object({
  id: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  partySize: z.number(),
  guestName: z.string().nullable(),
  guestEmail: z.string().nullable(),
  status: ReservationStatusSchema,
  notes: z.string().nullable(),
});

/** Guest-safe party-invite view (The Invitation). No booker identity, notes or ids. */
export interface InviteRsvp {
  firstName: string;
  status: "IN" | "OUT";
}

export interface InviteData {
  /** `address` is present once the venue has saved it. */
  venue: { name: string; slug: string; address?: ManagedVenueAddress };
  /** Venue-local calendar date, YYYY-MM-DD. */
  date: string;
  /** Venue-local start time, HH:mm. */
  time: string;
  /** How long the table is booked; absent from an older API. */
  durationMinutes?: number;
  partySize: number;
  rsvps: InviteRsvp[];
  status: string;
}

const managedVenueAddressSchema: z.ZodSchema<ManagedVenueAddress> = z.object({
  line1: z.string(),
  line2: z.string().optional(),
  city: z.string(),
  region: z.string(),
  postalCode: z.string(),
  country: z.string(),
});

const inviteDataSchema: z.ZodSchema<InviteData> = z.object({
  venue: z.object({
    name: z.string(),
    slug: z.string(),
    address: managedVenueAddressSchema.optional(),
  }),
  date: z.string(),
  time: z.string(),
  durationMinutes: z.number().optional(),
  partySize: z.number(),
  rsvps: z.array(z.object({ firstName: z.string(), status: z.enum(["IN", "OUT"]) })),
  status: z.string(),
});

/** Guest-safe Big Table proposal view (#11813). No requester identity, notes or ids. */
export interface ProposalData {
  venue: {
    name: string;
    slug: string;
    currencyCode: string;
    /** `address` and `phone` are present once the venue has saved them. */
    address?: ManagedVenueAddress;
    phone?: string;
    theme?: VenueTheme;
    /** Venue cancellation policy from Booking rules, when configured (#15402). */
    cancellationPolicy?: {
      freeCancellationHours: number;
      lateCancellationFeePercent: number | null;
      noShowFeePercent: number | null;
    };
  };
  /** Requested event date, YYYY-MM-DD. */
  date: string;
  /** Venue-local start time, HH:MM, when set. */
  startTime?: string | null;
  /** Venue-local end time, HH:MM, when set. */
  endTime?: string | null;
  status: "SENT" | "ACCEPTED" | "CHANGES_REQUESTED" | "DECLINED" | "EXPIRED";
  seatCount: number;
  pricePerHeadCents: number | null;
  minimumSpendCents: number | null;
  depositCents: number;
  arrangement: { tableIds: string[] };
  floorPlan: { id: string; name: string; layoutJson: unknown } | null;
  tables: Array<{
    id: string;
    name: string;
    capacity: number;
    floorPlanId: string | null;
    shapeMetadata: unknown;
  }>;
}

const proposalDataSchema: z.ZodSchema<ProposalData> = z.object({
  venue: z.object({
    name: z.string(),
    slug: z.string(),
    currencyCode: z.string(),
    address: managedVenueAddressSchema.optional(),
    phone: z.string().optional(),
    theme: VenueThemeSchema.optional(),
    cancellationPolicy: z
      .object({
        freeCancellationHours: z.number(),
        lateCancellationFeePercent: z.number().nullable(),
        noShowFeePercent: z.number().nullable(),
      })
      .optional(),
  }),
  date: z.string(),
  startTime: z.string().nullable().optional(),
  endTime: z.string().nullable().optional(),
  status: z.enum(["SENT", "ACCEPTED", "CHANGES_REQUESTED", "DECLINED", "EXPIRED"]),
  seatCount: z.number(),
  pricePerHeadCents: z.number().nullable(),
  minimumSpendCents: z.number().nullable(),
  depositCents: z.number(),
  arrangement: z.object({ tableIds: z.array(z.string()) }),
  floorPlan: z.object({ id: z.string(), name: z.string(), layoutJson: z.unknown() }).nullable(),
  tables: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      capacity: z.number(),
      floorPlanId: z.string().nullable(),
      shapeMetadata: z.unknown(),
    })
  ),
});

/** Result of accepting a proposal (#11814). */
export type ProposalAcceptResult =
  | { status: "ACCEPTED" }
  | { status: "PAYMENT_REQUIRED"; clientSecret: string; amountCents: number; currency: string };

const proposalAcceptSchema: z.ZodSchema<ProposalAcceptResult> = z.union([
  z.object({ status: z.literal("ACCEPTED") }),
  z.object({
    status: z.literal("PAYMENT_REQUIRED"),
    clientSecret: z.string(),
    amountCents: z.number(),
    currency: z.string(),
  }),
]);

/** Result of a guest declining or requesting changes on a proposal (#12878). */
export interface ProposalDeclineResult {
  status: "DECLINED" | "CHANGES_REQUESTED";
}

const proposalDeclineSchema: z.ZodSchema<ProposalDeclineResult> = z.object({
  status: z.enum(["DECLINED", "CHANGES_REQUESTED"]),
});

/** The booker's view of their party invite: RSVP counts only, no names. */
export interface ManagedInviteSummary {
  invited: boolean;
  confirmed: number;
  declined: number;
  partySize: number;
}

const managedInviteSummarySchema: z.ZodSchema<ManagedInviteSummary> = z.object({
  invited: z.boolean(),
  confirmed: z.number(),
  declined: z.number(),
  partySize: z.number(),
});

const manageReservationDataSchema: z.ZodType<ManageReservationData> = ManageReservationLookupSchema;

const RESERVATION_BASE_PATH = "/api/v1/reservations";

/** A saved change, and what staff should know about it. */
export interface ReservationUpdateResult {
  reservation: Reservation;
  warningCode?: "DEPOSIT_WOULD_EXPIRE";
}

export class ReservationsClient {
  constructor(private client: ApiClient) {}

  /**
   * Moves Autopilot suggests for a service date (read-only; nothing is applied). Omit `date`
   * for the venue's current service date.
   */
  async getAutopilotProposals(params: {
    venueId: string;
    date?: string;
  }): Promise<AutopilotProposals> {
    return (await this.client.call(autopilotProposalsEndpoints.get, { query: params })).data;
  }

  /**
   * End-of-service summary for a venue's service date (counts only). Omit
   * `date` for the service day that is running (after midnight, the day that opened).
   */
  async getEndOfServiceSummary(params: {
    venueId: string;
    date?: string;
  }): Promise<EndOfServiceSummary> {
    return (await this.client.call(endOfServiceEndpoints.get, { query: params })).data;
  }

  /** Today's bookings by channel at the venue (counts only). */
  async getBookingChannels(params: { venueId: string }): Promise<DailyBookingMetricsBody> {
    return (await this.client.call(bookingChannelEndpoints.daily, { query: params })).data;
  }

  /**
   * Turned-away searches by weekday and hour (counts only). Omit `from`/`to`
   * for the last 28 days ending today in the venue's own time zone.
   */
  async getLostDemand(params: {
    venueId: string;
    from?: string;
    to?: string;
  }): Promise<LostDemand> {
    return (await this.client.call(lostDemandEndpoints.get, { query: params })).data;
  }

  /**
   * Estimate how many turned-away searches a new seating (weekday + `HH:MM` time)
   * would have served. Read-only; an estimate, never a forecast.
   */
  async getLostDemandWhatIf(params: {
    venueId: string;
    weekday: number;
    time: string;
    minParty?: number;
    maxParty?: number;
    from?: string;
    to?: string;
  }): Promise<LostDemandWhatIf> {
    return (await this.client.call(lostDemandEndpoints.whatIf, { query: params })).data;
  }

  /**
   * List reservations with optional filters
   */
  async list(params: ListReservationsParams = {}): Promise<PaginatedResponse<Reservation>> {
    return this.client.get<PaginatedResponse<Reservation>>(
      RESERVATION_BASE_PATH,
      params as QueryParams,
      reservationListSchema
    );
  }

  /**
   * Get current user's reservations
   */
  async me(page = 1, limit = 10): Promise<PaginatedResponse<Reservation>> {
    return this.client.get<PaginatedResponse<Reservation>>(
      `${RESERVATION_BASE_PATH}/me?page=${page}&limit=${limit}`,
      undefined,
      reservationListSchema
    );
  }

  /**
   * Get a reservation by ID
   */
  async get(id: string): Promise<Reservation> {
    return this.client.getOne<Reservation>(
      `${RESERVATION_BASE_PATH}/${id}`,
      undefined,
      ReservationSchema
    );
  }

  /**
   * Create a new reservation
   */
  async create(data: CreateReservationRequest): Promise<Reservation> {
    return this.client.postOne<Reservation>(RESERVATION_BASE_PATH, data, ReservationSchema);
  }

  /**
   * Update a reservation
   */
  async update(id: string, data: UpdateReservationRequest): Promise<Reservation> {
    return this.client.patchOne<Reservation>(
      `${RESERVATION_BASE_PATH}/${id}`,
      data,
      ReservationSchema
    );
  }

  /**
   * `update()`, plus the code of a warning about the saved change (#14695). An unknown code from a
   * newer server is dropped, never a failed save.
   */
  async updateWithWarning(
    id: string,
    data: UpdateReservationRequest
  ): Promise<ReservationUpdateResult> {
    const { data: reservation, warningCode } = await this.client.call(
      reservationsEndpoints.update,
      {
        params: { id },
        body: data,
      }
    );
    return {
      reservation,
      ...(warningCode === "DEPOSIT_WOULD_EXPIRE" && { warningCode }),
    };
  }

  /**
   * Mark a reservation as a no-show. A thin wrapper over the same PATCH
   * `update()` uses, but reads through `patch()` (not `patchOne()`'s
   * `{ data: T }`-only envelope) to also surface the optional top-level
   * `warning` the server sets when something non-fatal needs staff attention
   * (e.g. the deposit was still pending, or was written off as
   * uncollectable) — `patchOne()`'s envelope schema silently strips any key
   * besides `data` (#5719 M2).
   *
   * `despiteSeating` goes ahead for a party on record as seated, which is refused without it.
   */
  async markNoShow(
    id: string,
    despiteSeating = false
  ): Promise<{ reservation: Reservation; warning?: string }> {
    const envelopeSchema = z.object({
      data: ReservationSchema,
      warning: z.string().optional(),
      warningCode: z.string().optional(),
    });
    const response = await this.client.patch(
      `${RESERVATION_BASE_PATH}/${id}`,
      { status: "NO_SHOW", ...(despiteSeating && { despiteSeating }) },
      envelopeSchema
    );
    return { reservation: response.data, ...(response.warning && { warning: response.warning }) };
  }

  /**
   * Cancel a reservation
   */
  async cancel(id: string, override?: PerRequestOptions): Promise<Reservation> {
    return this.client.deleteOne<Reservation>(
      `${RESERVATION_BASE_PATH}/${id}`,
      ReservationSchema,
      override
    );
  }

  /**
   * Cancel a reservation with an optional reason and note
   */
  async cancelWithReason(
    id: string,
    reason?: { cancellationReason?: string; cancellationNote?: string }
  ): Promise<Reservation> {
    return this.client.patchOne<Reservation>(
      `${RESERVATION_BASE_PATH}/${id}`,
      {
        status: "CANCELLED",
        ...reason,
      },
      ReservationSchema
    );
  }

  /**
   * Create a walk-in reservation
   */
  async walkIn(data: WalkInRequest): Promise<Reservation> {
    return this.client.postOne<Reservation>(
      `${RESERVATION_BASE_PATH}/walk-in`,
      data,
      ReservationSchema
    );
  }

  /**
   * Look up a reservation via a guest-facing manage token (public, unauthenticated).
   * Encodes the token internally and unwraps the `{ data }` envelope.
   */
  async manageReservation(token: string): Promise<ManageReservationData> {
    return this.client.getOne<ManageReservationData>(
      `/public/v1/reservations/manage?token=${encodeURIComponent(token)}`,
      undefined,
      manageReservationDataSchema
    );
  }

  /** Read a shareable party invite (public, unauthenticated). 404 unknown, 410 ended. */
  async getInvite(token: string): Promise<InviteData> {
    return this.client.getOne<InviteData>(
      `/public/v1/invites/${encodeURIComponent(token)}`,
      undefined,
      inviteDataSchema
    );
  }

  /**
   * Read the post-visit guest feedback context for a signed feedback token
   * (public, unauthenticated). Returns zero guest PII. 401 bad/expired, 404 not found.
   */
  async getPublicFeedback(token: string): Promise<GuestFeedbackContext> {
    return (await this.client.call(publicFeedbackEndpoints.get, { params: { token } })).data;
  }

  /**
   * Submit post-visit guest feedback for a signed feedback token (public,
   * unauthenticated). 400 validation, 401 bad/expired, 404 not found, 409 already submitted.
   */
  async submitPublicFeedback(
    token: string,
    body: GuestFeedbackSubmit
  ): Promise<{ submitted: true }> {
    return (await this.client.call(publicFeedbackEndpoints.submit, { params: { token }, body }))
      .data;
  }

  /** Read a Big Table proposal by its link token (public, unauthenticated). 404 unknown or malformed. */
  async getProposal(token: string): Promise<ProposalData> {
    return this.client.getOne<ProposalData>(
      `/public/v1/proposals/${encodeURIComponent(token)}`,
      undefined,
      proposalDataSchema
    );
  }

  /**
   * Accept a Big Table proposal (#11814). Holds the tables and starts the deposit: the answer is
   * either `ACCEPTED` (nothing to pay) or `PAYMENT_REQUIRED` with the Stripe client secret. The
   * proposal is only accepted once the deposit is held. 404 unknown, 409 a table was taken,
   * 410 expired, 502 payment provider unavailable.
   */
  async acceptProposal(token: string): Promise<ProposalAcceptResult> {
    return this.client.postOne<ProposalAcceptResult>(
      `/public/v1/proposals/${encodeURIComponent(token)}/accept`,
      {},
      proposalAcceptSchema
    );
  }

  /**
   * Decline or request changes on a Big Table proposal (#12878). Releases any open table holds
   * and saves the optional guest note. A decline closes the request; `requestChanges` leaves it
   * open for a revised proposal (#14545).
   */
  async declineProposal(
    token: string,
    note?: string,
    { requestChanges = false }: { requestChanges?: boolean } = {}
  ): Promise<ProposalDeclineResult> {
    return this.client.postOne<ProposalDeclineResult>(
      `/public/v1/proposals/${encodeURIComponent(token)}/decline`,
      { ...(note && { note }), ...(requestChanges && { requestChanges }) },
      proposalDeclineSchema
    );
  }

  /**
   * RSVP to a party invite with a first name only. 404 unknown, 409 full, 410 ended. Sending the
   * `replyId` an earlier reply returned changes that reply. An older API returns no `replyId`.
   */
  async rsvpInvite(
    token: string,
    rsvp: InviteRsvp & { replyId?: string }
  ): Promise<{ replyId?: string }> {
    return this.client.postOne(
      `/public/v1/invites/${encodeURIComponent(token)}/rsvp`,
      rsvp,
      z.object({ ok: z.literal(true), replyId: z.string().optional() })
    );
  }

  /**
   * Mint a shareable party invite for the reservation the manage token opens. Returns the
   * invite token (never derived from the manage token). 409 when the booking is cancelled.
   */
  async createManagedInvite(token: string): Promise<string> {
    const response = await this.client.request<{ data: { inviteToken: string } }>(
      "/public/v1/reservations/manage/invite",
      { method: "POST", headers: { Authorization: `Bearer ${token}` } },
      z.object({ data: z.object({ inviteToken: z.string() }) })
    );
    return response.data.inviteToken;
  }

  /** RSVP counts across the reservation's live invites. */
  async getManagedInviteSummary(token: string): Promise<ManagedInviteSummary> {
    const response = await this.client.request<{ data: ManagedInviteSummary }>(
      "/public/v1/reservations/manage/invite",
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      z.object({ data: managedInviteSummarySchema })
    );
    return response.data;
  }

  /** Opt-in cross-venue group recognition consent status for this reservation (#13703). */
  async getManagedGroupRecognition(token: string): Promise<GroupGuestConsentStatus> {
    return (
      await this.client.call(
        groupRecognitionEndpoints.get,
        { query: {} },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /** Explicitly opt in to cross-venue Regulars Club and dietary recognition (#13703). */
  async enableManagedGroupRecognition(token: string): Promise<GroupGuestConsentStatus> {
    return (
      await this.client.call(
        groupRecognitionEndpoints.enable,
        { query: {} },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /** Revoke cross-venue group recognition consent in 1 tap (#13703). */
  async revokeManagedGroupRecognition(token: string): Promise<GroupGuestConsentStatus> {
    return (
      await this.client.call(
        groupRecognitionEndpoints.revoke,
        { query: {} },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /**
   * Create a revocable authorization for a single approved reservation time change (#13118).
   */
  async createManagedTimeUpgrade(
    token: string,
    body: CreateTimeUpgradeAuthorizationRequest
  ): Promise<ReservationTimeUpgradeAuthorization> {
    return (
      await this.client.call(
        timeUpgradeEndpoints.create,
        { body },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /**
   * Read the active time-upgrade authorization and withdrawal history for a reservation (#13118).
   */
  async getManagedTimeUpgrade(token: string): Promise<TimeUpgradeAuthorizationView> {
    return (
      await this.client.call(
        timeUpgradeEndpoints.get,
        { query: {} },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /**
   * Revoke an active time-upgrade authorization (#13118). Preserves withdrawal history.
   */
  async revokeManagedTimeUpgrade(
    token: string,
    authorizationId: string,
    body?: RevokeTimeUpgradeAuthorizationRequest
  ): Promise<ReservationTimeUpgradeAuthorization> {
    return (
      await this.client.call(
        timeUpgradeEndpoints.revoke,
        { params: { authorizationId }, body },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    ).data;
  }

  /**
   * Cancel a reservation via a guest-facing manage token (public, unauthenticated).
   * The token is sent as an `Authorization: Bearer` header rather than a query
   * param — the manage-token middleware prefers it for mutating requests.
   */
  async cancelManaged(
    token: string,
    reason?: { cancellationReason?: string; cancellationNote?: string }
  ): Promise<{ status: ReservationStatus }> {
    const schema = z.object({ status: ReservationStatusSchema });
    const response = await this.client.request<{ data: { status: ReservationStatus } }>(
      "/public/v1/reservations/manage",
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
        body: reason ? JSON.stringify(reason) : undefined,
      },
      z.object({ data: schema })
    );
    return response.data;
  }

  /**
   * Tell the venue the party is running late or has arrived (public,
   * token-authenticated). Information only: the booking is never changed.
   * Refusals surface as `ApiClientError`: 400/401/403/404/410 token problems,
   * 409 (not confirmed / outside the signal window), 429 (cap or rate limit).
   */
  async signalManaged(token: string, signal: GuestSignal): Promise<GuestSignal> {
    const schema = z.object({
      data: z.union([
        z.object({ kind: z.literal("arrived") }),
        z.object({
          kind: z.literal("running-late"),
          minutes: z.union([z.literal(5), z.literal(15), z.literal(30)]),
        }),
      ]),
    });
    const response = await this.client.request<{ data: GuestSignal }>(
      "/public/v1/reservations/manage/signal",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(signal),
      },
      schema
    );
    return response.data;
  }

  /**
   * Rebook a venue-cancelled reservation into one of its offers (public,
   * token-authenticated). `offerId` is the offer's `id`. Refusals surface as
   * `ApiClientError`: 409 (already rebooked / slot gone) and 422 (the venue
   * takes a deposit, or the booking gate refuses the time).
   */
  async rebookManaged(token: string, offerId: string): Promise<RebookedReservation> {
    const schema = z.object({
      data: z.object({ reservationId: z.string(), startTime: z.string() }),
      manageToken: z.string(),
    });
    const response = await this.client.request<{
      data: { reservationId: string; startTime: string };
      manageToken: string;
    }>(
      "/public/v1/reservations/manage/rebook",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ offerId }),
      },
      schema
    );
    return { ...response.data, manageToken: response.manageToken };
  }

  /**
   * Modify a reservation via a guest-facing manage token (public, unauthenticated).
   * When a hold is passed, its id goes in the body and its session in
   * `x-session-id` so the server can prove the guest owns the new slot.
   */
  async modifyManaged(
    token: string,
    changes: ManagedReservationChanges,
    hold?: { holdId: string; sessionId: string }
  ): Promise<ManagedReservation> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (hold) headers["x-session-id"] = hold.sessionId;
    const response = await this.client.request<{ data: { reservation: ManagedReservation } }>(
      "/public/v1/reservations/manage",
      {
        method: "PATCH",
        headers,
        body: JSON.stringify(hold ? { ...changes, holdId: hold.holdId } : changes),
      },
      z.object({ data: z.object({ reservation: managedReservationSchema }) })
    );
    return response.data.reservation;
  }
}
