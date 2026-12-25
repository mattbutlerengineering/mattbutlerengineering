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
  GuestAgentMandateSchema,
  GuestAgentTokenSchema,
  MintedGuestAgentTokenSchema,
} from "../guest-agent-token.js";

const API_ROOT = "/api";
const PUBLIC_MANAGE_AGENT_TOKENS_PATH = "/public/manage/:token/agent-tokens";
export const GUEST_AGENT_TOKEN_VERIFY_PATH = `${API_ROOT}/v1/internal/guest-agent-tokens/verify`;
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
  guestId: z.string(),
  prefix: z.string(),
  label: z.string(),
  scopes: GuestAgentMandateSchema,
});

export type VerifiedGuestAgentToken = z.infer<typeof VerifiedGuestAgentTokenSchema>;

const codedProblemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.string().optional(),
});

const coded = (description: string) => ({ description, body: codedProblemBody });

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
