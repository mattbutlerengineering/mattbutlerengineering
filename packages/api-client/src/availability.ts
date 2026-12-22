import type { z } from "zod";
import type {
  GoldenHourReport,
  TimeSlot,
  PublicAvailabilityResponse,
  PublicClosedDate,
  PublicSection,
  DateAvailability,
  ReservationHold,
  CreateHoldRequest,
  ConfirmHoldRequest,
  Occasion,
  SeatingPreference,
  Reservation,
  PublicReservationSource,
  AvailabilityConfigState,
  AvailabilityConfigV2State,
  AvailabilityConfigSaveResult,
  AvailabilityChangesPage,
  AvailabilityChangesQuery,
  AvailabilityDaySummary,
  ClosureAlongside,
  ClosureAlongsideV2,
  ClosureImpact,
  ClosureNoticePreview,
  ClosureNoticePreviewBody,
  ClosureResult,
  ClosuresResult,
  ClosureSummary,
  ClosureCallListEntry,
  ClosureTargetV2,
  RetryRefundsResult,
  CreateClosureBodySchema,
  CreateClosuresBodySchema,
  CreateClosureV2BodySchema,
  CreateClosuresV2BodySchema,
  DateRule,
  ReopenResult,
  ReopenSeen,
  SetTonightBodySchema,
  TonightResult,
  AvailabilityCheckBody,
  AvailabilityCheckResult,
  DayTraceResult,
  WalkQuery,
  WalkResult,
  PreviewAvailabilityBody,
  PreviewAvailabilityV2Body,
  PreviewResult,
  PutAvailabilityConfigBodySchema,
  PutAvailabilityConfigV2BodySchema,
  HolidayDecision,
  HolidayDecisionKind,
} from "@mbe/types";
import {
  AVAILABILITY_PREFIX,
  availabilityConfigEndpoints,
  holdEndpoints,
  holidayDecisionEndpoints,
  publicAvailabilityEndpoints,
} from "@mbe/types";
import type { ApiClient, PerRequestOptions, QueryParams } from "./client.js";

export interface GetTimeSlotsParams {
  venueId: string;
  date: string;
  partySize: number;
  duration?: number;
}

export interface GetVenueTimeSlotsParams {
  date: string;
  partySize: number;
}

export interface GetDatesParams {
  venueId: string;
  startDate: string;
  endDate: string;
  partySize: number;
}

/** What `saveConfig` sends; `scopeConflicts` defaults to `keep`. */
export type SaveAvailabilityConfigRequest = z.input<typeof PutAvailabilityConfigBodySchema>;

/** What `saveConfigV2` sends. */
export type SaveAvailabilityConfigV2Request = z.input<typeof PutAvailabilityConfigV2BodySchema>;

/** What `createClosure` sends; `decisions` defaults to none. */
export type CreateClosureRequest = z.input<typeof CreateClosureBodySchema>;

/** What `createClosureV2` sends; `decisions` defaults to none. */
export type CreateClosureV2Request = z.input<typeof CreateClosureV2BodySchema>;

/** What `createClosures` sends; each item's `decisions` defaults to none. */
export type CreateClosuresRequest = z.input<typeof CreateClosuresBodySchema>;

/** What `createClosuresV2` sends; each item's `decisions` defaults to none. */
export type CreateClosuresV2Request = z.input<typeof CreateClosuresV2BodySchema>;

/** What `setTonight` sends; `decisions` defaults to none. */
export type SetTonightRequest = z.input<typeof SetTonightBodySchema>;

/** One table on the guest map: only what a guest may see. */
export interface PublicTableMapTable {
  id: string;
  name: string;
  shapeMetadata: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    rotation?: number;
    shape?: string;
    color?: string;
  } | null;
  capacity: number;
  features: string[];
  /** Optional seat-selection upgrade fee in cents; null or absent when free. */
  upgradeFeeCents?: number | null;
  /** Optional minimum-spend guarantee in cents; null or absent when none. */
  minimumSpendCents?: number | null;
  available: boolean;
}

export interface PublicTableMap {
  enabled: boolean;
  tables: PublicTableMapTable[];
}

/** One table on the public floor-plan peek: geometry only, no name, capacity or status. */
export interface PublicFloorPlanPeekTable {
  shape: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

export interface PublicFloorPlanPeek {
  enabled: boolean;
  tables: PublicFloorPlanPeekTable[];
}

export class AvailabilityClient {
  goldenHour(venueId: string, date: string, partySize: number, live = false) {
    return this.client.getOne<GoldenHourReport>(`${AVAILABILITY_PREFIX}/${venueId}/golden-hour`, {
      date,
      partySize,
      live: String(live),
    });
  }
  constructor(private client: ApiClient) {}

  /**
   * Get available time slots for a venue on a specific date
   */
  async getTimeSlots(params: GetTimeSlotsParams): Promise<TimeSlot[]> {
    const { venueId, ...query } = params;
    return this.client.getOne<TimeSlot[]>(`/api/v1/availability/${venueId}`, query as QueryParams);
  }

  /**
   * Same staff route as {@link getTimeSlots}, but returns the whole response:
   * the slots plus the engine's `closure` and `bookingPaused` notices, for
   * signed-in callers that must tell "closed" from "fully booked" without
   * going through the public (rate-limited, demand-logging) route.
   */
  async getVenueAvailability(
    venueId: string,
    params: GetVenueTimeSlotsParams
  ): Promise<PublicAvailabilityResponse> {
    return this.client.get<PublicAvailabilityResponse>(`/api/v1/availability/${venueId}`, {
      date: params.date,
      partySize: params.partySize,
    });
  }

  /**
   * Get available time slots for a venue addressed by slug — the public,
   * unauthenticated route the anonymous booking widget must use. Unlike
   * {@link getTimeSlots} (staff, JWT-gated), the server resolves the venue
   * from the slug and returns only available slots; `duration` is not
   * accepted because the venue's own turn-time rules decide it.
   */
  async getTimeSlotsForVenue(slug: string, params: GetVenueTimeSlotsParams): Promise<TimeSlot[]> {
    return this.client.getOne<TimeSlot[]>(publicAvailabilityPath(slug), {
      date: params.date,
      partySize: params.partySize,
    });
  }

  /**
   * Same public route as {@link getTimeSlotsForVenue}, but returns the whole
   * response — the slots plus the engine's per-date `closure` and venue-level
   * `bookingPaused` — for callers that must tell "closed" from "fully booked".
   */
  async getPublicAvailability(
    slug: string,
    params: GetVenueTimeSlotsParams & {
      experienceId?: string;
      sectionId?: string;
      /** Venue-local preferred time (HH:mm), forwarded for anonymous missed-search tracking (#13119). */
      time?: string;
      /** Symmetric acceptable window around `time` in minutes (0–240); never filters fallback slots (#13119). */
      windowMinutes?: number;
    }
  ): Promise<PublicAvailabilityResponse> {
    return this.client.call(publicAvailabilityEndpoints.list, {
      params: { slug },
      query: {
        date: params.date,
        partySize: String(params.partySize),
        ...(params.experienceId ? { experienceId: params.experienceId } : {}),
        ...(params.sectionId ? { sectionId: params.sectionId } : {}),
        ...(params.time ? { time: params.time } : {}),
        ...(params.windowMinutes !== undefined
          ? { windowMinutes: String(params.windowMinutes) }
          : {}),
      },
    });
  }

  /**
   * Guest-selectable sections on the venue's active floor plan (#10485).
   * Unauthenticated, addressed by venue slug.
   */
  async getPublicSections(slug: string): Promise<PublicSection[]> {
    return this.client.getOne<PublicSection[]>(`/public/v1/venues/${slug}/sections`);
  }

  /**
   * The venue's tables for one slot and which are free (Choose Your Table).
   * `time` is the slot's ISO start exactly as the availability listing gives it.
   * `enabled` is false when the venue has not turned guest table choice on.
   */
  async getPublicTableMap(
    slug: string,
    params: { date: string; time: string; partySize: number }
  ): Promise<PublicTableMap> {
    return this.client.getOne<PublicTableMap>(`/public/v1/venues/${slug}/table-map`, {
      date: params.date,
      time: params.time,
      partySize: String(params.partySize),
    });
  }

  /** The venue's read-only floor-plan layout; `enabled` is false unless the venue opted in. */
  async getPublicFloorPlanPeek(slug: string): Promise<PublicFloorPlanPeek> {
    return this.client.getOne<PublicFloorPlanPeek>(`/public/v1/venues/${slug}/floor-plan-peek`);
  }

  /**
   * The dates in `from`..`to` (at most 60 days) the venue is closed, each with
   * its guest message, from the public route — so a calendar can disable them
   * before a guest picks one.
   */
  async getClosedDates(
    slug: string,
    range: { from: string; to: string }
  ): Promise<PublicClosedDate[]> {
    return this.client.getOne<PublicClosedDate[]>(`${publicAvailabilityPath(slug)}/dates`, {
      from: range.from,
      to: range.to,
    });
  }

  /**
   * Get dates with availability in a range
   */
  async getDates(params: GetDatesParams): Promise<DateAvailability[]> {
    const { venueId, ...query } = params;
    return this.client.getOne<DateAvailability[]>(
      `/api/v1/availability/${venueId}/dates`,
      query as QueryParams
    );
  }

  /** A venue's availability config and the `version` a save must send back. */
  async getConfig(venueId: string): Promise<AvailabilityConfigState> {
    const response = await this.client.call(availabilityConfigEndpoints.getConfig, {
      params: { id: venueId },
    });
    return response.data;
  }

  /**
   * Save config changes with a compare-and-set on `expectedVersion`. A stale
   * version, an invalid config and a change that strands bookings reject with
   * an `ApiClientError` whose `problemDetails.code` is `version-conflict`
   * (with `winningChange`), `invalid-config` (with `issues`) or
   * `stranded-bookings` (with `reservations`).
   */
  async saveConfig(
    venueId: string,
    body: SaveAvailabilityConfigRequest
  ): Promise<AvailabilityConfigSaveResult> {
    const response = await this.client.call(availabilityConfigEndpoints.putConfig, {
      params: { id: venueId },
      body,
    });
    return response.data;
  }

  /**
   * Read-only preview of which future bookings a draft date rule (closure,
   * special hours or Tonight change) would affect, grouped by date and kind.
   * Requires a Manager.
   */
  async getClosureImpact(
    venueId: string,
    rule: DateRule,
    alongside?: ClosureAlongside
  ): Promise<ClosureImpact> {
    const response = await this.client.call(availabilityConfigEndpoints.closureImpact, {
      params: { id: venueId },
      body: alongside ? { rule, alongside } : { rule },
    });
    return response.data;
  }

  /** The email and SMS a guest would be sent for one Step 2 outcome, rendered by the server. */
  async getClosureNoticePreview(
    venueId: string,
    body: ClosureNoticePreviewBody
  ): Promise<ClosureNoticePreview> {
    const response = await this.client.call(availabilityConfigEndpoints.closureNoticePreview, {
      params: { id: venueId },
      body,
    });
    return response.data;
  }

  /**
   * Saves a closure (or special hours / Tonight change) with one decision per
   * affected group. `idempotencyKey` makes a retry safe: a replay returns the
   * first result, so the call is retried on a network error. Rejects with a
   * problem `code` of `version-conflict`, `decision-required`,
   * `invalid-decision`, `move-unavailable` or `invalid-config`.
   */
  async createClosure(
    venueId: string,
    body: CreateClosureRequest,
    idempotencyKey: string
  ): Promise<ClosureResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.createClosure,
      { params: { id: venueId }, body },
      { headers: { "Idempotency-Key": idempotencyKey }, idempotentRetry: true }
    );
    return response.data;
  }

  /**
   * Saves several closures in one transaction (the Add special date sheet): all or none, each
   * with its own decisions. `idempotencyKey` makes a retry replay the first results.
   */
  async createClosures(
    venueId: string,
    body: CreateClosuresRequest,
    idempotencyKey: string
  ): Promise<ClosuresResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.createClosures,
      { params: { id: venueId }, body },
      { headers: { "Idempotency-Key": idempotencyKey }, idempotentRetry: true }
    );
    return response.data;
  }

  /**
   * What an unsaved draft changes: per-date added/removed times for 30 days
   * from `focusDate`, the focus day, and a page of the future bookings in
   * `scope` it would strand. Read-only, so a gateway failure is retried. A
   * 503 `preview-timeout` rejects with an `ApiClientError`; keep the last
   * good preview.
   */
  async previewConfig(venueId: string, body: PreviewAvailabilityBody): Promise<PreviewResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.previewAvailability,
      { params: { id: venueId }, body },
      { idempotentRetry: true }
    );
    return response.data;
  }

  /**
   * A page of the venue's availability history, newest first. `revertible`
   * marks the one change that can still be undone.
   */
  async listChanges(
    venueId: string,
    query: AvailabilityChangesQuery = {}
  ): Promise<AvailabilityChangesPage> {
    const response = await this.client.call(availabilityConfigEndpoints.listChanges, {
      params: { id: venueId },
      query,
    });
    return response.data;
  }

  /**
   * Undo a change by applying its stored inverse as a new save. Requires a
   * Manager. Rejects with an `ApiClientError` whose `problemDetails.code` is
   * `guests-notified`, `already-reverted`, `superseded`, `not-revertable`,
   * `version-conflict` or `stranded-bookings`.
   */
  async revertChange(
    venueId: string,
    changeId: string,
    expectedVersion: number
  ): Promise<AvailabilityConfigSaveResult> {
    const response = await this.client.call(availabilityConfigEndpoints.revertChange, {
      params: { id: venueId, changeId },
      body: { expectedVersion },
    });
    return response.data;
  }

  /** Sent / Rebooked / Unreachable and refund counts per closure (Special dates tab). */
  async listClosures(venueId: string): Promise<ClosureSummary[]> {
    const response = await this.client.call(availabilityConfigEndpoints.listClosures, {
      params: { id: venueId },
    });
    return response.data;
  }

  /** Guests a closure told without a confirmed delivery or rebooking. */
  async closureCallList(venueId: string, ruleId: string): Promise<ClosureCallListEntry[]> {
    const response = await this.client.call(availabilityConfigEndpoints.closureCallList, {
      params: { id: venueId, ruleId },
    });
    return response.data;
  }

  /** Re-enqueues a closure's `pending` / `failed` refunds (Manager). */
  async retryClosureRefunds(venueId: string, ruleId: string): Promise<RetryRefundsResult> {
    const response = await this.client.call(availabilityConfigEndpoints.retryClosureRefunds, {
      params: { id: venueId, ruleId },
    });
    return response.data;
  }

  /**
   * Reopens a closure; guests it cancelled stay cancelled. `seen` is the rule and its skips and
   * one-date edits as this caller read them: if they differ now the server answers 409
   * `version-conflict` and changes nothing. Without it the rule is reopened as it is. `date`
   * (Manager, with `seen`) reopens only that date of a bounded range.
   */
  async reopenClosure(
    venueId: string,
    ruleId: string,
    tellCancelledGuests: boolean,
    override?: PerRequestOptions,
    seen?: ReopenSeen,
    date?: string
  ): Promise<ReopenResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.reopenClosure,
      {
        params: { id: venueId, ruleId },
        body: { tellCancelledGuests, ...(seen ? { seen } : {}), ...(date ? { date } : {}) },
      },
      override
    );
    return response.data;
  }

  /**
   * Applies one Tonight change (pause online, close early, stop a window,
   * block tables, pacing) for the current service day; it ends at the day's
   * boundary on its own. `body.ruleId` makes a retry safe. A close-early with
   * bookings rejects with `decision-required` until `decisions` answer each
   * affected group.
   */
  async setTonight(venueId: string, body: SetTonightRequest): Promise<TonightResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.setTonight,
      { params: { id: venueId }, body },
      { idempotentRetry: true }
    );
    return response.data;
  }

  /** Ends a Tonight change early; bookings a close-early cancelled stay cancelled. */
  async endTonight(
    venueId: string,
    ruleId: string,
    override?: PerRequestOptions
  ): Promise<ReopenResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.endTonight,
      { params: { id: venueId, ruleId } },
      override
    );
    return response.data;
  }

  /** Calendar summaries for each service date from `from` to `to` inclusive (≤62 days). */
  async listDays(
    venueId: string,
    range: { from: string; to: string }
  ): Promise<AvailabilityDaySummary[]> {
    const response = await this.client.call(availabilityConfigEndpoints.listDays, {
      params: { id: venueId },
      query: { from: range.from, to: range.to },
    });
    return response.data;
  }

  /**
   * Every candidate time of one date for a party, with the first rule that removed each
   * (a stable code plus the rule's facts) and the day's "Why this day" layers. Any member may read.
   */
  async traceDay(
    venueId: string,
    request: { date: string; partySize: number }
  ): Promise<DayTraceResult> {
    const response = await this.client.call(availabilityConfigEndpoints.traceDay, {
      params: { id: venueId },
      query: { date: request.date, partySize: request.partySize },
    });
    return response.data;
  }

  /**
   * One request (date, venue-local HH:mm time, party, channel) walked through the eight gates of the
   * availability pipeline: the outcome, one reason code for a refusal, and a record per gate. Any member may read.
   */
  async walkRequest(venueId: string, request: WalkQuery): Promise<WalkResult> {
    const response = await this.client.call(availabilityConfigEndpoints.walkRequest, {
      params: { id: venueId },
      query: request,
    });
    return response.data;
  }

  /** The venue's holiday decisions from `from` to `to` inclusive (≤400 days), by date. Any member may read. */
  async listHolidayDecisions(
    venueId: string,
    range: { from: string; to: string }
  ): Promise<HolidayDecision[]> {
    const response = await this.client.call(holidayDecisionEndpoints.list, {
      params: { id: venueId },
      query: { from: range.from, to: range.to },
    });
    return response.data;
  }

  /** Records a Manager's answer for one date. Idempotent: a repeat returns the existing row. */
  async setHolidayDecision(
    venueId: string,
    serviceDate: string,
    decision: HolidayDecisionKind
  ): Promise<HolidayDecision> {
    const response = await this.client.call(holidayDecisionEndpoints.set, {
      params: { id: venueId, serviceDate },
      body: { decision },
    });
    return response.data;
  }

  /** Clears the answer for one date. Idempotent: a date with no decision is still a success. */
  async clearHolidayDecision(venueId: string, serviceDate: string): Promise<void> {
    await this.client.call(holidayDecisionEndpoints.clear, {
      params: { id: venueId, serviceDate },
    });
  }

  /**
   * Ask the booking gate whether it would take a staff (phone) booking:
   * `ok`, `soft` (limits a reason can override), or `hard` (closures, never
   * overridable), each with a human message.
   */
  async checkBooking(
    venueId: string,
    body: AvailabilityCheckBody
  ): Promise<AvailabilityCheckResult> {
    const response = await this.client.call(availabilityConfigEndpoints.check, {
      params: { id: venueId },
      body,
    });
    return response.data;
  }

  // ── ADR-041 V2 endpoints (Stage 4/5, #12838 / #12839) ────────────────────

  /** A venue's V2 folded availability config and the `version` a save must send back. */
  async getConfigV2(venueId: string): Promise<AvailabilityConfigV2State> {
    const response = await this.client.call(availabilityConfigEndpoints.getConfigV2, {
      params: { id: venueId },
    });
    return response.data;
  }

  /** Save V2 availability config changes with compare-and-set on `expectedVersion`. */
  async saveConfigV2(
    venueId: string,
    body: SaveAvailabilityConfigV2Request
  ): Promise<AvailabilityConfigSaveResult> {
    const response = await this.client.call(availabilityConfigEndpoints.putConfigV2, {
      params: { id: venueId },
      body,
    });
    return response.data;
  }

  /** Read-only preview of an unsaved V2 availability draft. */
  async previewConfigV2(venueId: string, body: PreviewAvailabilityV2Body): Promise<PreviewResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.previewAvailabilityV2,
      { params: { id: venueId }, body },
      { idempotentRetry: true }
    );
    return response.data;
  }

  /** Read-only impact preview for a draft V2 DateException or AvailabilityBlock. */
  async getClosureImpactV2(
    venueId: string,
    target: ClosureTargetV2,
    alongside?: ClosureAlongsideV2
  ): Promise<ClosureImpact> {
    const response = await this.client.call(availabilityConfigEndpoints.closureImpactV2, {
      params: { id: venueId },
      body: alongside ? { target, alongside } : { target },
    });
    return response.data;
  }

  /** Saves a V2 DateException or AvailabilityBlock with Step 2 decisions and Idempotency-Key. */
  async createClosureV2(
    venueId: string,
    body: CreateClosureV2Request,
    idempotencyKey: string
  ): Promise<ClosureResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.createClosureV2,
      { params: { id: venueId }, body },
      { headers: { "Idempotency-Key": idempotencyKey }, idempotentRetry: true }
    );
    return response.data;
  }

  /** Saves several V2 date exceptions or blocks in one transaction. */
  async createClosuresV2(
    venueId: string,
    body: CreateClosuresV2Request,
    idempotencyKey: string
  ): Promise<ClosuresResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.createClosuresV2,
      { params: { id: venueId }, body },
      { headers: { "Idempotency-Key": idempotencyKey }, idempotentRetry: true }
    );
    return response.data;
  }

  /** Reopens a V2 DateException or AvailabilityBlock; optional `seen` guards concurrent edits. */
  async reopenClosureV2(
    venueId: string,
    ruleId: string,
    tellCancelledGuests: boolean,
    override?: PerRequestOptions,
    seen?: ClosureTargetV2,
    date?: string
  ): Promise<ReopenResult> {
    const response = await this.client.call(
      availabilityConfigEndpoints.reopenClosureV2,
      {
        params: { id: venueId, ruleId },
        body: { tellCancelledGuests, ...(seen ? { seen } : {}), ...(date ? { date } : {}) },
      },
      override
    );
    return response.data;
  }
}

export class HoldsClient {
  private sessionId: string | null = null;

  constructor(private client: ApiClient) {}

  /**
   * Set session ID for hold operations
   */
  setSessionId(sessionId: string): void {
    this.sessionId = sessionId;
  }

  /**
   * Get current session ID
   */
  getSessionId(): string | null {
    return this.sessionId;
  }

  /**
   * Create a hold on a time slot
   */
  async create(data: CreateHoldRequest): Promise<{ hold: ReservationHold; sessionId: string }> {
    // Generate session ID before the request so create and confirm use the same ID
    if (!this.sessionId) {
      this.sessionId = crypto.randomUUID();
    }

    const response = await this.client.call(holdEndpoints.create, {
      body: data,
      headers: { "x-session-id": this.sessionId },
    });

    return { hold: response.data, sessionId: this.sessionId };
  }

  /**
   * Get a hold by ID
   */
  async get(id: string): Promise<ReservationHold> {
    return (await this.client.call(holdEndpoints.get, { params: { id } })).data;
  }

  /**
   * Release a hold
   */
  async release(id: string): Promise<void> {
    if (!this.sessionId) {
      throw new Error("Session ID required to release hold");
    }

    await this.client.call(holdEndpoints.release, {
      params: { id },
      headers: { "x-session-id": this.sessionId },
    });
  }

  /**
   * Confirm a hold and create a reservation. `manageToken` (present whenever
   * the server can mint one) is the self-service token for the manage/cancel
   * page — callers thread it into the guest-facing confirmation UI.
   */
  async confirm(
    id: string,
    details: ConfirmHoldRequest
  ): Promise<{ reservation: Reservation; manageToken?: string }> {
    if (!this.sessionId) {
      throw new Error("Session ID required to confirm hold");
    }

    const response = await this.client.call(holdEndpoints.confirm, {
      params: { id },
      body: details,
      headers: { "x-session-id": this.sessionId },
    });

    return { reservation: response.data, manageToken: response.manageToken };
  }

  /* ── Public, slug-scoped hold surface (#4487) ───────────────────────────
   * The four methods above target the staff hold routes, which require a JWT.
   * Anonymous callers (the embeddable booking widget) use the methods below:
   * the venue is named by slug and resolved server-side, never taken from a
   * client-supplied `venueId`, and the per-IP active-hold cap applies. Each
   * carries the same `x-session-id` capability token, which for this path is
   * minted by the server at create time and returned on the hold.
   */

  /**
   * Create a hold on a time slot for a venue addressed by slug. `endTime` is
   * derived server-side from the venue's turn-time rules, so it is not sent.
   */
  async createForVenue(
    slug: string,
    data: {
      date: string;
      startTime: string;
      partySize: number;
      tableId?: string;
      sectionId?: string;
      experienceId?: string;
      acceptedDeparture?: string;
    }
  ): Promise<{ hold: ReservationHold; sessionId: string }> {
    const response = await this.client.request<{ data: ReservationHold }>(publicHoldsPath(slug), {
      method: "POST",
      body: JSON.stringify(data),
    });

    // Unlike the staff route, the server mints the session id here — adopt it
    // so the subsequent get/release/confirm can prove ownership.
    this.sessionId = response.data.sessionId;
    return { hold: response.data, sessionId: response.data.sessionId };
  }

  /** Get a hold by ID, scoped to the venue slug that created it. */
  async getForVenue(slug: string, holdId: string): Promise<ReservationHold> {
    const response = await this.client.request<{ data: ReservationHold }>(
      `${publicHoldsPath(slug)}/${holdId}`,
      { headers: this.sessionHeaders("read") }
    );

    return response.data;
  }

  /** Release a hold, scoped to the venue slug that created it. */
  async releaseForVenue(slug: string, holdId: string): Promise<void> {
    await this.client.request<void>(`${publicHoldsPath(slug)}/${holdId}`, {
      method: "DELETE",
      headers: this.sessionHeaders("release"),
    });
  }

  /**
   * Confirm a hold into a reservation, scoped to the venue slug that created
   * it. `guestId` is deliberately absent from the accepted details — only the
   * authenticated staff route may attach a hold to an existing guest record.
   */
  async confirmForVenue(
    slug: string,
    holdId: string,
    details: {
      guestName?: string;
      guestEmail?: string;
      guestPhone?: string;
      notes?: string;
      occasion?: Occasion;
      seatingPreference?: SeatingPreference;
      /** The guest's widget locale tag; later notices are written in it. */
      locale?: string;
      /** Booking channel attribution from ?src= / ?source= (#12879); restricted to public channels. */
      source?: PublicReservationSource;
    }
  ): Promise<{ reservation: Reservation; manageToken?: string; depositRequired: boolean }> {
    const response = await this.client.request<{
      data: Reservation;
      manageToken?: string;
      depositRequired?: boolean;
    }>(`${publicHoldsPath(slug)}/${holdId}/confirm`, {
      method: "POST",
      body: JSON.stringify(details),
      headers: this.sessionHeaders("confirm"),
    });

    return {
      reservation: response.data,
      manageToken: response.manageToken,
      // The server decides the deposit for this booking (including a repeat
      // no-show guest); absent reads as "none".
      depositRequired: response.depositRequired ?? false,
    };
  }

  /** Session-id header for the public path; throws when ownership is unprovable. */
  private sessionHeaders(action: string): Record<string, string> {
    if (!this.sessionId) {
      throw new Error(`Session ID required to ${action} hold`);
    }
    return { "x-session-id": this.sessionId };
  }
}

function publicAvailabilityPath(slug: string): string {
  return `/public/v1/venues/${slug}/availability`;
}

function publicHoldsPath(slug: string): string {
  return `/public/v1/venues/${slug}/holds`;
}
