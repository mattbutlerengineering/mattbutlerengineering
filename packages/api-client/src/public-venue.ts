import type {
  GuestRecognition,
  WaitlistJoinRequest,
  WaitlistJoinResult,
  WaitlistEstimate,
  TimeWaitlistEligibility,
  TimeWaitlistJoinRequest,
  TimeWaitlistJoinResult,
  TimeWaitlistStatusView,
  ReservationHold,
  CreateDepositPaymentIntentRequest,
  DepositPaymentIntent,
  PublicMemberStatus,
  CreateSlotAlertBody,
  SlotAlertResponse,
  SlotAlertStatusView,
  ClaimSlotAlertResponse,
  BookingStepName,
} from "@mbe/types";
import type { EventRequestBody, EventRequestResult } from "@mbe/types/schemas";
import {
  GuestRecognitionSchema,
  WaitlistJoinResultSchema,
  WaitlistEstimateSchema,
  TimeWaitlistEligibilitySchema,
  TimeWaitlistJoinResultSchema,
  TimeWaitlistStatusViewSchema,
  DepositPaymentIntentSchema,
  PublicMemberStatusSchema,
  GUEST_CHECKOUT_TOKEN_HEADER,
  EventRequestResultSchema,
  SlotAlertResponseSchema,
  ClaimSlotAlertResponseSchema,
  slotAlertEndpoints,
  bookingStepEndpoints,
} from "@mbe/types";
import { z } from "zod";
import type { ApiClient } from "./client.js";

/**
 * Unauthenticated endpoints backing the embeddable public booking widget,
 * all scoped by venue slug. Each method owns its own path construction,
 * schema-validated envelope unwrap, and normalized errors.
 */
export class PublicVenueClient {
  constructor(private client: ApiClient) {}

  /**
   * Recognize a returning guest by email for a venue.
   */
  async recognizeGuest(slug: string, email: string): Promise<GuestRecognition> {
    return this.client.getOne<GuestRecognition>(
      `/public/v1/venues/${slug}/guests/recognize`,
      { email },
      GuestRecognitionSchema
    );
  }

  /**
   * Whether the client's `x-member-token` opens the Regulars Club early window at this venue,
   * and how many days early (#9627). Every failure reads as `{ member: false, leadDays: 0 }`.
   */
  async memberStatus(slug: string): Promise<PublicMemberStatus> {
    return this.client.getOne<PublicMemberStatus>(
      `/public/v1/venues/${slug}/member`,
      undefined,
      PublicMemberStatusSchema
    );
  }

  /** Counts one reached step of the public booking page (ADR-103). Says nothing about the guest. */
  async countBookingStep(slug: string, step: BookingStepName): Promise<void> {
    await this.client.call(bookingStepEndpoints.count, { params: { slug }, body: { step } });
  }

  /**
   * Join a venue's walk-in waitlist.
   */
  async joinWaitlist(slug: string, data: WaitlistJoinRequest): Promise<WaitlistJoinResult> {
    return this.client.postOne<WaitlistJoinResult>(
      `/public/v1/venues/${slug}/waitlist`,
      data,
      WaitlistJoinResultSchema
    );
  }

  /**
   * Request an event for a party larger than the venue maximum (The Big Table, #11562).
   */
  async requestEvent(slug: string, data: EventRequestBody): Promise<EventRequestResult> {
    return this.client.postOne<EventRequestResult>(
      `/public/v1/venues/${slug}/event-requests`,
      data,
      EventRequestResultSchema
    );
  }

  /**
   * The guest's live position and wait estimate for their own entry, read with
   * the `statusToken` returned by {@link joinWaitlist}.
   */
  async waitlistEstimate(slug: string, statusToken: string): Promise<WaitlistEstimate> {
    return this.client.getOne<WaitlistEstimate>(
      `/public/v1/venues/${slug}/waitlist/status`,
      { token: statusToken },
      WaitlistEstimateSchema
    );
  }

  /** Check whether a specific requested time is eligible for the time-based waitlist (ADR-042). */
  async timeWaitlistEligibility(
    slug: string,
    params: { date: string; time: string; partySize: number }
  ): Promise<TimeWaitlistEligibility> {
    return this.client.getOne<TimeWaitlistEligibility>(
      `/public/v1/venues/${slug}/time-waitlist/eligibility`,
      { date: params.date, time: params.time, partySize: String(params.partySize) },
      TimeWaitlistEligibilitySchema
    );
  }

  /** Join the time-based waitlist for a full seating (ADR-042). */
  async joinTimeWaitlist(
    slug: string,
    data: TimeWaitlistJoinRequest
  ): Promise<TimeWaitlistJoinResult> {
    return this.client.postOne<TimeWaitlistJoinResult>(
      `/public/v1/venues/${slug}/time-waitlist`,
      data,
      TimeWaitlistJoinResultSchema
    );
  }

  /** Read the live status of a guest's time-based waitlist entry. */
  async timeWaitlistStatus(slug: string, statusToken: string): Promise<TimeWaitlistStatusView> {
    return this.client.getOne<TimeWaitlistStatusView>(
      `/public/v1/venues/${slug}/time-waitlist/status`,
      { token: statusToken },
      TimeWaitlistStatusViewSchema
    );
  }

  /** Leave a time-based waitlist entry. */
  async leaveTimeWaitlist(slug: string, statusToken: string): Promise<{ status: string }> {
    return this.client.postOne<{ status: string }>(
      `/public/v1/venues/${slug}/time-waitlist/leave`,
      {
        token: statusToken,
      }
    );
  }

  /** Claim an offered time-based waitlist spot, creating a hold. */
  async claimTimeWaitlist(
    slug: string,
    claimToken: string
  ): Promise<{ hold: ReservationHold; sessionId: string }> {
    return this.client.postOne<{ hold: ReservationHold; sessionId: string }>(
      `/public/v1/venues/${slug}/time-waitlist/claim`,
      { claimToken }
    );
  }

  /** Subscribe to a date-specific cancellation backfill alert (#12877). */
  async createSlotAlert(slug: string, data: CreateSlotAlertBody): Promise<SlotAlertResponse> {
    return this.client.postOne<SlotAlertResponse>(
      `/public/v1/venues/${slug}/slot-alerts`,
      data,
      SlotAlertResponseSchema
    );
  }

  /** Validate a slot alert claim token via POST and retrieve the pre-held reservation slot (#12877). */
  async claimSlotAlert(slug: string, claimToken: string): Promise<ClaimSlotAlertResponse> {
    return this.client.postOne<ClaimSlotAlertResponse>(
      `/public/v1/venues/${slug}/slot-alerts/claim`,
      { claimToken },
      ClaimSlotAlertResponseSchema
    );
  }

  /** Read a slot alert's non-PII status using its signed manage token (#13122, #13626). */
  async slotAlertStatus(slug: string, manageToken: string): Promise<SlotAlertStatusView> {
    const response = await this.client.call(
      slotAlertEndpoints.status,
      { params: { slug }, query: {} },
      { headers: { Authorization: `Bearer ${manageToken}` } }
    );
    return response.data;
  }

  /** Decline an offered slot alert using its signed manage token and cascade the slot (#13122, #13626). */
  async declineSlotAlert(slug: string, manageToken: string): Promise<SlotAlertStatusView> {
    const response = await this.client.call(
      slotAlertEndpoints.decline,
      { params: { slug }, body: {} },
      { headers: { Authorization: `Bearer ${manageToken}` } }
    );
    return response.data;
  }

  /** Cancel a slot alert using its signed manage token (#13122, #13626). */
  async cancelSlotAlert(slug: string, manageToken: string): Promise<SlotAlertStatusView> {
    const response = await this.client.call(
      slotAlertEndpoints.cancel,
      { params: { slug }, query: {} },
      { headers: { Authorization: `Bearer ${manageToken}` } }
    );
    return response.data;
  }

  /**
   * Create a Stripe PaymentIntent for a reservation's deposit.
   * `sessionId` is the booking session that confirmed the reservation
   * (`api.holds.getSessionId()`), sent as `x-session-id` — the server's
   * proof of ownership (#6304).
   */
  async depositIntent(
    slug: string,
    data: CreateDepositPaymentIntentRequest,
    sessionId: string,
    /** From an agent's checkout link: names the guest the deposit is for (#13902). */
    guestToken?: string
  ): Promise<DepositPaymentIntent> {
    const response = await this.client.request(
      `/public/v1/venues/${slug}/deposits/payment-intent`,
      {
        method: "POST",
        body: JSON.stringify(data),
        headers: {
          "x-session-id": sessionId,
          ...(guestToken === undefined ? {} : { [GUEST_CHECKOUT_TOKEN_HEADER]: guestToken }),
        },
      },
      z.object({ data: DepositPaymentIntentSchema })
    );
    return response.data;
  }
}
