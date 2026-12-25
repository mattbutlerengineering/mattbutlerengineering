import { z } from "zod";

/** Plaintext prefix for mandate-scoped guest agent tokens (#13689). */
export const GUEST_AGENT_TOKEN_PREFIX = "mbe_gat_";

/** Most active guest agent tokens one guest may hold per venue (#13689). */
export const GUEST_AGENT_TOKEN_MAX_ACTIVE = 5;

/** Longest a guest agent token may live: one year. */
export const GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS = 365;

/** Maximum party size a guest mandate may authorize. */
export const GUEST_AGENT_TOKEN_MAX_PARTY_SIZE = 20;

/** Maximum deposit amount (in cents) a guest mandate may authorize. */
export const GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS = 500_000;

/** Longest label accepted when minting a guest agent token. */
export const GUEST_AGENT_TOKEN_LABEL_MAX_LENGTH = 80;

/** Longest tool name accepted in `GuestAgentAudit`. */
export const GUEST_AGENT_AUDIT_TOOL_MAX_LENGTH = 100;

/**
 * Mandate caps bound to a guest agent token: limits what the linked AI
 * assistant may book, spend on deposits, read, or cancel on the guest's behalf.
 */
export const GuestAgentMandateSchema = z.object({
  maxPartySize: z.number().int().min(1).max(GUEST_AGENT_TOKEN_MAX_PARTY_SIZE),
  maxDepositCents: z.number().int().min(0).max(GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS),
  shareDietary: z.boolean().default(false),
  allowCancel: z.boolean().default(false),
});

/** Request payload to mint a new guest agent token. */
export const CreateGuestAgentTokenRequestSchema = GuestAgentMandateSchema.extend({
  label: z.string().trim().min(1).max(GUEST_AGENT_TOKEN_LABEL_MAX_LENGTH),
  /** Days until the token expires; omit for a token with no fixed expiry. */
  expiresInDays: z.number().int().min(1).max(GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS).optional(),
});

/** Public representation of a guest agent token (never includes hash or plaintext). */
export const GuestAgentTokenSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  guestId: z.string(),
  /** Leading characters of the token (e.g. `mbe_gat_abcd`) for display only. */
  prefix: z.string(),
  label: z.string(),
  maxPartySize: z.number().int().min(1),
  maxDepositCents: z.number().int().min(0),
  shareDietary: z.boolean(),
  allowCancel: z.boolean(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** Mint response: the only time the plaintext `mbe_gat_...` token is returned. */
export const MintedGuestAgentTokenSchema = GuestAgentTokenSchema.extend({
  token: z.string(),
});

/** Explicit reason a presented guest agent token failed verification. */
export const GuestAgentVerifyFailureReasonSchema = z.enum([
  "INVALID_PREFIX",
  "NOT_FOUND",
  "REVOKED",
  "EXPIRED",
]);

/** Candidate action checked against a token's mandate caps. */
export const GuestAgentMandateActionSchema = z.object({
  partySize: z.number().int().min(1).optional(),
  depositCents: z.number().int().min(0).optional(),
  cancel: z.boolean().optional(),
});

/** Explicit reason an action violated a token's mandate caps. */
export const GuestAgentMandateViolationReasonSchema = z.enum([
  "PARTY_SIZE_EXCEEDED",
  "DEPOSIT_EXCEEDED",
  "CANCEL_NOT_ALLOWED",
]);

/** Zero-PII audit entry for a tool call executed with a guest agent token. */
export const GuestAgentAuditEntrySchema = z.object({
  id: z.string(),
  tokenId: z.string(),
  venueId: z.string(),
  tool: z.string().min(1).max(GUEST_AGENT_AUDIT_TOOL_MAX_LENGTH),
  confirmNonce: z.string().nullable(),
  statusCode: z.number().int().nullable(),
  createdAt: z.string(),
});

export type GuestAgentMandate = z.infer<typeof GuestAgentMandateSchema>;
export type CreateGuestAgentTokenRequest = z.infer<typeof CreateGuestAgentTokenRequestSchema>;
export type GuestAgentToken = z.infer<typeof GuestAgentTokenSchema>;
export type MintedGuestAgentToken = z.infer<typeof MintedGuestAgentTokenSchema>;
export type GuestAgentVerifyFailureReason = z.infer<typeof GuestAgentVerifyFailureReasonSchema>;
export type GuestAgentMandateAction = z.infer<typeof GuestAgentMandateActionSchema>;
export type GuestAgentMandateViolationReason = z.infer<
  typeof GuestAgentMandateViolationReasonSchema
>;
export type GuestAgentAuditEntry = z.infer<typeof GuestAgentAuditEntrySchema>;
