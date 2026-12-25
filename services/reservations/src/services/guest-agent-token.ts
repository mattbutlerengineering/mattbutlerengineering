import { createHash, randomBytes } from "node:crypto";
import {
  GUEST_AGENT_TOKEN_MAX_ACTIVE,
  GUEST_AGENT_TOKEN_PREFIX,
  type CreateGuestAgentTokenRequest,
  type GuestAgentMandate,
  type GuestAgentMandateAction,
  type GuestAgentMandateViolationReason,
  type GuestAgentToken,
  type GuestAgentTokenListItem,
  type GuestAgentVerifyFailureReason,
  type MintedGuestAgentToken,
} from "@mbe/types";
import type {
  GuestAgentToken as GuestAgentTokenRow,
  PrismaClient,
} from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

const DISPLAY_PREFIX_LENGTH = GUEST_AGENT_TOKEN_PREFIX.length + 4;
const DAY_MS = 24 * 60 * 60 * 1000;
/** `lastUsedAt` is stamped at most this often, matching personal access tokens. */
const LAST_USED_GRANULARITY_MS = 60 * 1000;
/** Prisma's unique-constraint violation code. */
const UNIQUE_VIOLATION = "P2002";

/** True when `value` has the shape of a guest agent token (not a PAT or JWT). */
export const isGuestAgentToken = (value: string): boolean =>
  value.startsWith(GUEST_AGENT_TOKEN_PREFIX);

/** Raised when a guest already holds the maximum active agent tokens in a venue. */
export class TooManyGuestAgentTokensError extends Error {
  constructor() {
    super(
      `This guest can hold at most ${GUEST_AGENT_TOKEN_MAX_ACTIVE} active agent tokens for this venue. Revoke one first.`
    );
    this.name = "TooManyGuestAgentTokensError";
  }
}

/** Raised when minting for a guest id that does not exist in the specified venue. */
export class GuestAgentGuestNotFoundError extends Error {
  constructor() {
    super("Guest not found in this venue.");
    this.name = "GuestAgentGuestNotFoundError";
  }
}

/** Raised when a confirm nonce was already used in `guest_agent_audit`. */
export class DuplicateGuestAgentConfirmNonceError extends Error {
  constructor() {
    super("This confirmation was already used.");
    this.name = "DuplicateGuestAgentConfirmNonceError";
  }
}

/** SHA-256 hex digest of a plaintext guest agent token for lookup and venue resolution. */
export const hashGuestAgentToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

const toGuestAgentToken = (row: GuestAgentTokenRow): GuestAgentToken => ({
  id: row.id,
  venueId: row.venueId,
  guestId: row.guestId,
  prefix: row.prefix,
  label: row.label,
  maxPartySize: row.maxPartySize,
  maxDepositCents: row.maxDepositCents,
  shareDietary: row.shareDietary,
  allowCancel: row.allowCancel,
  expiresAt: row.expiresAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export type VerifyGuestAgentTokenResult =
  { ok: true; token: GuestAgentToken } | { ok: false; reason: GuestAgentVerifyFailureReason };

export type ValidateMandateResult =
  { ok: true } | { ok: false; reason: GuestAgentMandateViolationReason; message: string };

/** Zero-PII audit entry written for a guest agent tool call. */
export interface GuestAgentAuditWriteInput {
  readonly tokenId: string;
  readonly venueId: string;
  readonly tool: string;
  readonly confirmNonce?: string | null;
  readonly statusCode?: number | null;
}

/**
 * Enforces a guest agent token's mandate caps for a candidate action:
 * `partySize <= maxPartySize`, `depositCents <= maxDepositCents`, and `allowCancel`.
 */
export function validateMandate(
  mandate: GuestAgentMandate,
  action: GuestAgentMandateAction
): ValidateMandateResult {
  if (action.partySize !== undefined && action.partySize > mandate.maxPartySize) {
    return {
      ok: false,
      reason: "PARTY_SIZE_EXCEEDED",
      message: `Party size ${action.partySize} exceeds the token limit of ${mandate.maxPartySize}.`,
    };
  }
  if (action.depositCents !== undefined && action.depositCents > mandate.maxDepositCents) {
    return {
      ok: false,
      reason: "DEPOSIT_EXCEEDED",
      message: `Deposit ${action.depositCents} cents exceeds the token limit of ${mandate.maxDepositCents} cents.`,
    };
  }
  if (action.cancel === true && !mandate.allowCancel) {
    return {
      ok: false,
      reason: "CANCEL_NOT_ALLOWED",
      message: "This token does not permit cancellations.",
    };
  }
  return { ok: true };
}

export function createGuestAgentTokenService(
  client: PrismaClient = prisma,
  now: () => Date = () => new Date()
) {
  return {
    /**
     * Mints a mandate-scoped guest agent token within `venueId`'s RLS context.
     * The plaintext `mbe_gat_...` token is returned once and only its SHA-256
     * hash is persisted. Concurrent mints for the same `(venueId, guestId)` are
     * serialized with a transaction-scoped Postgres advisory lock (#13545).
     */
    async mint(
      venueId: string,
      guestId: string,
      input: CreateGuestAgentTokenRequest
    ): Promise<MintedGuestAgentToken> {
      const at = now();
      const lockKey = `guest_agent_token_mint:${venueId}:${guestId}`;

      return inVenueTransaction(client, venueId, async (tx) => {
        // Serialize concurrent mints for the same guest/venue so parallel
        // requests cannot exceed GUEST_AGENT_TOKEN_MAX_ACTIVE via TOCTOU.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

        const guest = await tx.guest.findFirst({
          where: { id: guestId, venueId },
          select: { id: true },
        });
        if (!guest) throw new GuestAgentGuestNotFoundError();

        const active = await tx.guestAgentToken.count({
          where: {
            venueId,
            guestId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
          },
        });
        if (active >= GUEST_AGENT_TOKEN_MAX_ACTIVE) throw new TooManyGuestAgentTokensError();

        const token = `${GUEST_AGENT_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
        const row = await tx.guestAgentToken.create({
          data: {
            venueId,
            guestId,
            tokenHash: hashGuestAgentToken(token),
            prefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
            label: input.label,
            maxPartySize: input.maxPartySize,
            maxDepositCents: input.maxDepositCents,
            shareDietary: input.shareDietary ?? false,
            allowCancel: input.allowCancel ?? false,
            expiresAt: input.expiresInDays
              ? new Date(at.getTime() + input.expiresInDays * DAY_MS)
              : null,
          },
        });
        return { ...toGuestAgentToken(row), token };
      });
    },

    /**
     * Lists active and revoked guest agent token metadata for `(venueId, guestId)`
     * inside `venueId`'s RLS context, including zero-PII audit entry counts.
     * Never selects or returns `tokenHash` or plaintext tokens.
     */
    async list(venueId: string, guestId: string): Promise<GuestAgentTokenListItem[]> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const rows = await tx.guestAgentToken.findMany({
          where: { venueId, guestId },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            venueId: true,
            guestId: true,
            prefix: true,
            label: true,
            maxPartySize: true,
            maxDepositCents: true,
            shareDietary: true,
            allowCancel: true,
            expiresAt: true,
            revokedAt: true,
            lastUsedAt: true,
            createdAt: true,
            updatedAt: true,
          },
        });
        if (rows.length === 0) return [];

        const counts = await tx.guestAgentAudit.groupBy({
          by: ["tokenId"],
          where: { venueId, tokenId: { in: rows.map((row) => row.id) } },
          _count: { _all: true },
        });
        const countByTokenId = new Map(counts.map((c) => [c.tokenId, c._count._all]));

        return rows.map((row) => ({
          id: row.id,
          venueId: row.venueId,
          guestId: row.guestId,
          prefix: row.prefix,
          label: row.label,
          maxPartySize: row.maxPartySize,
          maxDepositCents: row.maxDepositCents,
          shareDietary: row.shareDietary,
          allowCancel: row.allowCancel,
          expiresAt: row.expiresAt?.toISOString() ?? null,
          revokedAt: row.revokedAt?.toISOString() ?? null,
          lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          auditCount: countByTokenId.get(row.id) ?? 0,
        }));
      });
    },

    /**
     * Verifies a presented plaintext guest agent token inside `venueId`'s RLS
     * context. Rejects non-`mbe_gat_` tokens (including `mbe_pat_...`)
     * immediately without querying the database. Cross-venue lookups return
     * `NOT_FOUND` (matching `guest-link.ts` so existence is never leaked).
     * Stamps `lastUsedAt` at most once per minute.
     */
    async verify(venueId: string, token: string): Promise<VerifyGuestAgentTokenResult> {
      if (!isGuestAgentToken(token)) {
        return { ok: false, reason: "INVALID_PREFIX" };
      }

      const tokenHash = hashGuestAgentToken(token);
      const at = now();

      return inVenueTransaction(client, venueId, async (tx) => {
        const row = await tx.guestAgentToken.findUnique({
          where: { tokenHash },
        });
        if (!row || row.venueId !== venueId) {
          return { ok: false, reason: "NOT_FOUND" };
        }
        if (row.revokedAt !== null) {
          return { ok: false, reason: "REVOKED" };
        }
        if (row.expiresAt !== null && row.expiresAt <= at) {
          return { ok: false, reason: "EXPIRED" };
        }

        const shouldStamp =
          row.lastUsedAt === null ||
          row.lastUsedAt.getTime() < at.getTime() - LAST_USED_GRANULARITY_MS;

        if (shouldStamp) {
          await tx.guestAgentToken.updateMany({
            where: {
              id: row.id,
              venueId,
              OR: [
                { lastUsedAt: null },
                { lastUsedAt: { lt: new Date(at.getTime() - LAST_USED_GRANULARITY_MS) } },
              ],
            },
            data: { lastUsedAt: at },
          });
        }

        return {
          ok: true,
          token: toGuestAgentToken(shouldStamp ? { ...row, lastUsedAt: at } : row),
        };
      });
    },

    /** Revokes a guest's token inside `venueId`'s RLS context. Returns `false` if not found or already revoked. */
    async revoke(venueId: string, guestId: string, id: string): Promise<boolean> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const { count } = await tx.guestAgentToken.updateMany({
          where: { id, venueId, guestId, revokedAt: null },
          data: { revokedAt: now() },
        });
        return count > 0;
      });
    },

    /**
     * Inserts a zero-PII audit entry in `guest_agent_audit` inside `venueId`'s
     * RLS context. Throws `DuplicateGuestAgentConfirmNonceError` on a replayed
     * `confirmNonce` (`P2002`).
     */
    async recordAudit(entry: GuestAgentAuditWriteInput): Promise<string> {
      return inVenueTransaction(client, entry.venueId, async (tx) => {
        try {
          const row = await tx.guestAgentAudit.create({
            data: {
              tokenId: entry.tokenId,
              venueId: entry.venueId,
              tool: entry.tool,
              confirmNonce: entry.confirmNonce ?? null,
              statusCode: entry.statusCode ?? null,
            },
            select: { id: true },
          });
          return row.id;
        } catch (error) {
          if (
            error !== null &&
            typeof error === "object" &&
            "code" in error &&
            (error as { code?: string }).code === UNIQUE_VIOLATION
          ) {
            throw new DuplicateGuestAgentConfirmNonceError();
          }
          throw error;
        }
      });
    },

    /** Stamps the final response status code on an existing audit row inside `venueId`'s RLS context. */
    async recordAuditStatus(venueId: string, id: string, statusCode: number): Promise<void> {
      await inVenueTransaction(client, venueId, async (tx) => {
        await tx.guestAgentAudit.updateMany({
          where: { id, venueId },
          data: { statusCode },
        });
      });
    },

    /**
     * Releases a reserved `confirmNonce` when an attempt stops before executing (e.g.
     * `402 DEPOSIT_CHECKOUT_REQUIRED`), keeping the audit row with its status code.
     */
    async releaseConfirmNonce(venueId: string, id: string, statusCode: number): Promise<void> {
      await inVenueTransaction(client, venueId, async (tx) => {
        await tx.guestAgentAudit.updateMany({
          where: { id, venueId },
          data: { confirmNonce: null, statusCode },
        });
      });
    },
  };
}

export const guestAgentTokenService = createGuestAgentTokenService();
