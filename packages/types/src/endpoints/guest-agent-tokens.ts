/**
 * Public guest-token management API and internal token verifier (#13690).
 *
 * Guests manage their mandate-scoped `mbe_gat_...` agent tokens from a verified
 * reservation manage token (`/public/manage/:token/agent-tokens`). Services
 * (e.g. `services/agent`) validate presented `Bearer mbe_gat_...` tokens via
 * the internal verifier endpoint authenticated with a shared service token.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  CreateGuestAgentTokenRequestSchema,
  GUEST_AGENT_AUDIT_TOOL_MAX_LENGTH,
  GuestAgentMandateSchema,
  GuestAgentTokenSchema,
  MintedGuestAgentTokenSchema,
} from "../guest-agent-token.js";
import {
  OccasionSchema,
  ReservationHoldSchema,
  SeatingPreferenceSchema,
} from "../schemas/reservation.js";

const API_ROOT = "/api";
const PUBLIC_MANAGE_AGENT_TOKENS_PATH = "/public/manage/:token/agent-tokens";
export const GUEST_AGENT_TOKEN_VERIFY_PATH = `${API_ROOT}/v1/internal/guest-agent-tokens/verify`;
export const GUEST_AGENT_INTERNAL_PREFIX = `${API_ROOT}/v1/internal/guest-agent`;
export const GUEST_AGENT_RESERVATIONS_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/reservations`;
export const GUEST_AGENT_HOLDS_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/holds`;
export const GUEST_AGENT_HOLDS_CONFIRM_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/holds/confirm`;
export const GUEST_AGENT_RESERVATION_PREVIEW_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/reservations/:id/preview`;
export const GUEST_AGENT_RESERVATION_MODIFY_OR_CANCEL_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/reservations/:id/modify-or-cancel`;
export const GUEST_AGENT_SLOT_ALERTS_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/slot-alerts`;
export const GUEST_AGENT_AUDIT_PATH = `${GUEST_AGENT_INTERNAL_PREFIX}/audit`;
export const GUEST_MCP_PATH = `${API_ROOT}/gen/guest-mcp`;
export const GUEST_AGENT_TOKEN_SERVICE_HEADER = "x-internal-service-token";

const ManageTokenParamsSchema = z.object({
  token: z.string().min(1).describe("Verified reservation manage token"),
});

const RevokeGuestAgentTokenParamsSchema = ManageTokenParamsSchema.extend({
  id: z.string().min(1).describe("Guest agent token ID"),
});

/** Listed token metadata with zero-PII audit summary count (never hash or plaintext). */
const GuestAgentTokenListItemSchema = GuestAgentTokenSchema.extend({
  auditCount: z.number().int().min(0),
});

export type GuestAgentTokenListItem = z.infer<typeof GuestAgentTokenListItemSchema>;

/** Resolved identity & mandate scopes returned by the internal verifier. */
const VerifiedGuestAgentTokenSchema = z.object({
  tokenId: z.string(),
  venueId: z.string(),
  venueSlug: z.string(),
  guestId: z.string(),
  prefix: z.string(),
  label: z.string(),
  scopes: GuestAgentMandateSchema,
});

export type VerifiedGuestAgentToken = z.infer<typeof VerifiedGuestAgentTokenSchema>;

const internalHeadersSchema = z.object({
  authorization: z.string().optional(),
  [GUEST_AGENT_TOKEN_SERVICE_HEADER]: z.string().optional(),
});

const ReservationIdParamsSchema = z.object({
  id: z.string().min(1).max(64),
});

export const GuestAgentReservationScopeSchema = z.enum(["upcoming", "recent", "all"]);
export type GuestAgentReservationScope = z.infer<typeof GuestAgentReservationScopeSchema>;

export const GuestAgentReservationListQuerySchema = z.object({
  scope: GuestAgentReservationScopeSchema.default("all"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const GuestAgentReservationProjectionSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  guestId: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  partySize: z.number().int().min(1),
  status: z.string(),
  occasion: z.string().nullable().optional(),
  seatingPreference: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  tableName: z.string().nullable().optional(),
  depositStatus: z.string().nullable().optional(),
});

export type GuestAgentReservationProjection = z.infer<typeof GuestAgentReservationProjectionSchema>;

export const GuestAgentCreateHoldBodySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().min(1),
    partySize: z.number().int().min(1).max(100),
    tableId: z.string().min(1).max(64).optional(),
    combinationId: z.string().min(1).max(64).optional(),
    sectionId: z.string().min(1).max(64).optional(),
    experienceId: z.string().min(1).max(64).optional(),
    acceptedDeparture: z.string().min(1).optional(),
    holdDurationMinutes: z.number().int().min(1).max(30).optional(),
  })
  .strict();

export const GuestAgentCreateHoldResponseDataSchema = z.object({
  hold: ReservationHoldSchema,
  sessionId: z.string(),
  estimatedDepositCents: z.number().int().min(0),
  upgradeFeeCents: z.number().int().min(0),
  totalDepositCents: z.number().int().min(0),
  currencyCode: z.string(),
  freeCancellationHours: z.number().nullable(),
  lateCancellationFeePercent: z.number().nullable(),
  noShowFeePercent: z.number().nullable(),
});

export type GuestAgentCreateHoldResponseData = z.infer<
  typeof GuestAgentCreateHoldResponseDataSchema
>;

export const GuestAgentConfirmHoldBodySchema = z
  .object({
    holdId: z.string().min(1).max(64),
    sessionId: z.string().min(1).max(128),
    confirmNonce: z.string().min(1).max(128),
    notes: z.string().max(500).optional(),
    occasion: OccasionSchema.optional(),
    seatingPreference: SeatingPreferenceSchema.optional(),
  })
  .strict();

export const GuestAgentConfirmHoldResponseDataSchema = z.object({
  reservation: GuestAgentReservationProjectionSchema,
  dietaryShared: z.boolean(),
  dietaryRestrictions: z.array(z.string()).optional(),
});

export type GuestAgentConfirmHoldResponseData = z.infer<
  typeof GuestAgentConfirmHoldResponseDataSchema
>;

export const GuestAgentPreviewReservationBodySchema = z
  .object({
    action: z.enum(["cancel", "modify"]),
    partySize: z.number().int().min(1).max(100).optional(),
    notes: z.string().max(500).optional(),
    occasion: OccasionSchema.optional(),
    seatingPreference: SeatingPreferenceSchema.optional(),
    holdId: z.string().min(1).max(64).optional(),
    sessionId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const GuestAgentCancellationFeePreviewSchema = z.object({
  feeType: z.enum(["none", "late", "noshow"]),
  feeAmountCents: z.number().int().min(0),
  refundAmountCents: z.number().int().min(0),
  depositAction: z.enum(["refund_full", "refund_partial", "forfeit"]),
  depositAmountCents: z.number().int().min(0),
  depositStatus: z.string().nullable(),
  currencyCode: z.string(),
  freeCancellationHours: z.number().nullable(),
});

export const GuestAgentPreviewReservationResponseDataSchema = z.object({
  action: z.enum(["cancel", "modify"]),
  reservation: GuestAgentReservationProjectionSchema,
  cancellationFee: GuestAgentCancellationFeePreviewSchema.optional(),
  proposedChanges: z
    .object({
      date: z.string().optional(),
      startTime: z.string().optional(),
      endTime: z.string().optional(),
      partySize: z.number().int().min(1).max(100).optional(),
      notes: z.string().max(500).optional(),
      occasion: OccasionSchema.optional(),
      seatingPreference: SeatingPreferenceSchema.optional(),
      holdId: z.string().min(1).max(64).optional(),
    })
    .optional(),
});

export type GuestAgentPreviewReservationResponseData = z.infer<
  typeof GuestAgentPreviewReservationResponseDataSchema
>;

export const GuestAgentModifyOrCancelBodySchema = z
  .object({
    action: z.enum(["cancel", "modify"]),
    confirmNonce: z.string().min(1).max(128),
    reason: z.string().max(200).optional(),
    note: z.string().max(500).optional(),
    partySize: z.number().int().min(1).max(100).optional(),
    notes: z.string().max(500).optional(),
    occasion: OccasionSchema.optional(),
    seatingPreference: SeatingPreferenceSchema.optional(),
    holdId: z.string().min(1).max(64).optional(),
    sessionId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const GuestAgentCreateSlotAlertBodySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    windowStartMin: z.number().int().min(0).max(1439),
    windowEndMin: z.number().int().min(1).max(1440),
    partySize: z.number().int().min(1).max(100),
    confirmNonce: z.string().min(1).max(128),
  })
  .strict();

export const GuestAgentSlotAlertResponseDataSchema = z.object({
  id: z.string(),
  date: z.string(),
  windowStartMin: z.number().int(),
  windowEndMin: z.number().int(),
  partySize: z.number().int(),
  status: z.string(),
  deduplicated: z.boolean(),
  createdAt: z.string(),
});

export type GuestAgentSlotAlertResponseData = z.infer<typeof GuestAgentSlotAlertResponseDataSchema>;

export const GuestAgentRecordAuditBodySchema = z
  .object({
    tool: z.string().min(1).max(GUEST_AGENT_AUDIT_TOOL_MAX_LENGTH),
    statusCode: z.number().int().min(100).max(599),
  })
  .strict();

const codedProblemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.string().optional(),
});

const coded = (description: string) => ({ description, body: codedProblemBody });

/** 402 at confirm: `checkoutUrl` is the hosted PaymentElement checkout, never card data (#13694). */
const depositCheckoutProblem = {
  description: "Deposit payment required before confirmation",
  body: codedProblemBody.extend({ checkoutUrl: z.string().url().optional() }),
};

const tokenInvalid = problem("Manage token invalid or malformed");
const tokenForbidden = problem("Manage token does not match the reservation");
const tokenExpired = problem("Manage link has expired");
const rateLimited = problem("Too many requests");

export const GuestAgentVerifyBodySchema = z.object({}).optional();

export const guestAgentTokenEndpoints = {
  mint: defineEndpoint({
    method: "POST",
    path: PUBLIC_MANAGE_AGENT_TOKENS_PATH,
    params: ManageTokenParamsSchema,
    body: CreateGuestAgentTokenRequestSchema,
    responses: {
      201: {
        description: "Minted guest agent token (plaintext returned once)",
        body: z.object({ data: MintedGuestAgentTokenSchema }),
      },
      400: coded("Reservation has no linked guest profile or invalid request body"),
      401: tokenInvalid,
      403: tokenForbidden,
      404: problem("Reservation or guest not found"),
      409: problem("Active guest agent token limit reached"),
      410: tokenExpired,
      429: rateLimited,
    },
  }),
  list: defineEndpoint({
    method: "GET",
    path: PUBLIC_MANAGE_AGENT_TOKENS_PATH,
    params: ManageTokenParamsSchema,
    responses: {
      200: {
        description: "Active and revoked guest agent token metadata",
        body: z.object({ data: z.array(GuestAgentTokenListItemSchema) }),
      },
      400: coded("Reservation has no linked guest profile"),
      401: tokenInvalid,
      403: tokenForbidden,
      404: problem("Reservation not found"),
      410: tokenExpired,
      429: rateLimited,
    },
  }),
  revoke: defineEndpoint({
    method: "DELETE",
    path: `${PUBLIC_MANAGE_AGENT_TOKENS_PATH}/:id`,
    params: RevokeGuestAgentTokenParamsSchema,
    responses: {
      204: { body: null },
      400: coded("Reservation has no linked guest profile"),
      401: tokenInvalid,
      403: tokenForbidden,
      404: problem("Reservation or token not found"),
      410: tokenExpired,
      429: rateLimited,
    },
  }),
  verify: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_TOKEN_VERIFY_PATH,
    headers: z.object({
      authorization: z.string().optional(),
      [GUEST_AGENT_TOKEN_SERVICE_HEADER]: z.string().optional(),
    }),
    body: GuestAgentVerifyBodySchema,
    responses: {
      200: {
        description: "Verified guest agent token identity and mandate scopes",
        body: z.object({ data: VerifiedGuestAgentTokenSchema }),
      },
      401: coded("Invalid internal service token or invalid/revoked/expired guest agent token"),
      429: rateLimited,
      503: problem("Internal verification is not configured"),
    },
  }),
};

/**
 * Internal guest-agent operational endpoints called by `services/agent` (#13693).
 * Every route requires both `x-internal-service-token` AND a live `Bearer mbe_gat_...`
 * token; venue and guest identity are always resolved server-side from the token hash.
 */
export const guestAgentInternalEndpoints = {
  listReservations: defineEndpoint({
    method: "GET",
    path: GUEST_AGENT_RESERVATIONS_PATH,
    headers: internalHeadersSchema,
    query: GuestAgentReservationListQuerySchema,
    responses: {
      200: {
        description: "Reservations scoped strictly to the token's { venueId, guestId }",
        body: z.object({ data: z.array(GuestAgentReservationProjectionSchema) }),
      },
      401: coded("Invalid internal service token or guest agent token"),
      429: rateLimited,
      503: problem("Internal service verification is not configured"),
    },
  }),
  createHold: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_HOLDS_PATH,
    headers: internalHeadersSchema,
    body: GuestAgentCreateHoldBodySchema,
    responses: {
      201: {
        description: "Created timed hold with deposit and cancellation policy summary",
        body: z.object({ data: GuestAgentCreateHoldResponseDataSchema }),
      },
      400: coded("Invalid hold request"),
      401: coded("Invalid internal service token or guest agent token"),
      403: coded("Mandate limit exceeded"),
      404: problem("Venue or table not found"),
      409: coded("Slot unavailable"),
      422: coded("Slot outside availability"),
      429: coded("Rate limit or active hold cap exceeded"),
      503: problem("Internal service verification is not configured"),
    },
  }),
  confirmHold: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_HOLDS_CONFIRM_PATH,
    headers: internalHeadersSchema,
    body: GuestAgentConfirmHoldBodySchema,
    responses: {
      201: {
        description: "Confirmed reservation with source = guest_agent",
        body: z.object({ data: GuestAgentConfirmHoldResponseDataSchema }),
      },
      400: coded("Invalid confirm request"),
      401: coded("Invalid internal service token or guest agent token"),
      402: depositCheckoutProblem,
      403: coded("Mandate limit exceeded or hold session mismatch"),
      404: problem("Hold or guest not found"),
      409: coded("Confirm nonce reused or slot unavailable"),
      410: coded("Hold expired"),
      422: coded("Slot outside availability"),
      429: rateLimited,
      503: problem("Internal service verification is not configured"),
    },
  }),
  previewReservation: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_RESERVATION_PREVIEW_PATH,
    headers: internalHeadersSchema,
    params: ReservationIdParamsSchema,
    body: GuestAgentPreviewReservationBodySchema,
    responses: {
      200: {
        description: "Preview of cancellation fee or modification before confirming",
        body: z.object({ data: GuestAgentPreviewReservationResponseDataSchema }),
      },
      400: coded("Invalid preview request"),
      401: coded("Invalid internal service token or guest agent token"),
      403: coded("Mandate limit exceeded"),
      404: coded("Reservation or hold not found"),
      409: coded("Reservation cannot be modified or cancelled in its current state"),
      410: coded("Hold expired"),
      429: rateLimited,
      503: problem("Internal service verification is not configured"),
    },
  }),
  modifyOrCancelReservation: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_RESERVATION_MODIFY_OR_CANCEL_PATH,
    headers: internalHeadersSchema,
    params: ReservationIdParamsSchema,
    body: GuestAgentModifyOrCancelBodySchema,
    responses: {
      200: {
        description: "Executed modification or cancellation",
        body: z.object({
          data: z.object({
            action: z.enum(["cancel", "modify"]),
            reservation: GuestAgentReservationProjectionSchema,
          }),
        }),
      },
      400: coded("Invalid modify or cancel request"),
      401: coded("Invalid internal service token or guest agent token"),
      403: coded("Mandate limit exceeded"),
      404: coded("Reservation or hold not found"),
      409: coded("Confirm nonce reused or reservation state conflict"),
      410: coded("Hold expired"),
      422: coded("Outside availability or modification policy"),
      429: rateLimited,
      500: coded("Cancellation or deposit failure"),
      503: problem("Internal service verification is not configured"),
    },
  }),
  createSlotAlert: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_SLOT_ALERTS_PATH,
    headers: internalHeadersSchema,
    body: GuestAgentCreateSlotAlertBodySchema,
    responses: {
      201: {
        description:
          "Subscribed to date-specific cancellation alert (or matched existing waiting alert)",
        body: z.object({ data: GuestAgentSlotAlertResponseDataSchema }),
      },
      400: coded("Invalid date, window, or guest missing contact info"),
      401: coded("Invalid internal service token or guest agent token"),
      403: coded("Mandate limit exceeded"),
      404: problem("Guest or venue not found"),
      409: coded("Confirm nonce reused"),
      429: rateLimited,
      503: problem("Internal service verification is not configured"),
    },
  }),
  recordAudit: defineEndpoint({
    method: "POST",
    path: GUEST_AGENT_AUDIT_PATH,
    headers: internalHeadersSchema,
    body: GuestAgentRecordAuditBodySchema,
    responses: {
      204: { body: null },
      400: coded("Invalid audit payload"),
      401: coded("Invalid internal service token or guest agent token"),
      429: rateLimited,
      503: problem("Internal service verification is not configured"),
    },
  }),
};
