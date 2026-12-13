import { createHash, randomBytes } from "node:crypto";
import type {
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
} from "@mbe/types/schemas";
import type { EventProposal } from "../generated/prisma/index.js";
import { resolveManageBaseUrl } from "../config/manage-base-url.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** A sent proposal's link stops working this long after it goes out. */
const LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** A request the guest or the clock already closed: nothing more may be sent for it. */
const CLOSED_REQUEST_STATUSES: ReadonlySet<string> = new Set(["DECLINED", "EXPIRED"]);

export type SaveProposalResult =
  | { ok: true; proposal: EventProposalSummary }
  | {
      ok: false;
      reason: "request_not_found" | "invalid_tables" | "deposit_exceeds_total" | "already_accepted";
    };

export type SendProposalResult =
  | ({ ok: true } & EventProposalSent)
  | {
      ok: false;
      reason: "proposal_not_found" | "already_accepted" | "already_sent" | "request_closed";
    };

/** The one place a public token is hashed; only this digest is ever stored. */
const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

function tableIdsOf(arrangement: unknown): string[] {
  const ids = (arrangement as { tableIds?: unknown } | null)?.tableIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

function toWire(row: EventProposal): EventProposalSummary {
  return {
    id: row.id,
    requestId: row.requestId,
    tableIds: tableIdsOf(row.arrangement),
    seatCount: row.seatCount,
    pricePerHeadCents: row.pricePerHeadCents,
    minimumSpendCents: row.minimumSpendCents,
    depositCents: row.depositCents,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

/** What the guest would pay in total: the larger of the per-head price and the minimum spend. */
function totalCents(body: EventProposalBody, partySize: number): number {
  return Math.max((body.pricePerHeadCents ?? 0) * partySize, body.minimumSpendCents ?? 0);
}

/**
 * The Big Table (#11562) owner side: build a table arrangement and terms for a
 * request, then send it. The builder works on table ids only and never mutates
 * the real floor plan. Runs in the venue's RLS context.
 */
export const eventProposalService = {
  async save(
    venueId: string,
    requestId: string,
    body: EventProposalBody
  ): Promise<SaveProposalResult> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const request = await tx.eventRequest.findFirst({ where: { id: requestId, venueId } });
      if (!request) return { ok: false, reason: "request_not_found" };

      // Serialise saves per request: without it two concurrent first saves both see no
      // proposal and each create one (no unique constraint on requestId).
      await tx.$queryRaw`SELECT id FROM event_requests WHERE id = ${requestId} FOR UPDATE`;

      const tables = await tx.table.findMany({
        where: { id: { in: body.tableIds }, venueId, isActive: true },
        select: { id: true, capacity: true },
      });
      if (tables.length !== body.tableIds.length) return { ok: false, reason: "invalid_tables" };

      if (body.depositCents > totalCents(body, request.partySize)) {
        return { ok: false, reason: "deposit_exceeds_total" };
      }

      const existing = await tx.eventProposal.findFirst({
        where: { requestId, venueId },
        orderBy: { createdAt: "desc" },
      });
      if (existing?.status === "ACCEPTED") return { ok: false, reason: "already_accepted" };

      const seatCount = tables.reduce((sum, t) => sum + t.capacity, 0);
      const terms = {
        arrangement: { tableIds: body.tableIds },
        seatCount,
        pricePerHeadCents: body.pricePerHeadCents ?? null,
        minimumSpendCents: body.minimumSpendCents ?? null,
        depositCents: body.depositCents,
      };
      const row = existing
        ? await tx.eventProposal.update({
            where: { id: existing.id },
            // A revision invalidates any link already sent: the guest must be sent the new terms.
            data: { ...terms, status: "DRAFT", tokenHash: null, expiresAt: null },
          })
        : await tx.eventProposal.create({ data: { venueId, requestId, ...terms } });
      return { ok: true, proposal: toWire(row) };
    });
  },

  /** Mints the public link. The plaintext exists only in this return value. */
  async send(venueId: string, requestId: string, proposalId: string): Promise<SendProposalResult> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const found = await tx.eventProposal.findFirst({
        where: { id: proposalId, requestId, venueId },
      });
      if (!found) return { ok: false, reason: "proposal_not_found" };
      if (found.status === "ACCEPTED") return { ok: false, reason: "already_accepted" };

      const eventRequest = await tx.eventRequest.findFirst({ where: { id: requestId, venueId } });
      if (!eventRequest) return { ok: false, reason: "proposal_not_found" };
      if (CLOSED_REQUEST_STATUSES.has(eventRequest.status)) {
        return { ok: false, reason: "request_closed" };
      }

      const token = randomBytes(32).toString("base64url");
      // Claim the draft atomically: a replayed or concurrent send matches no row, so only one
      // link is ever minted per revision. Re-sending needs a revision, which resets to DRAFT.
      const claimed = await tx.eventProposal.updateMany({
        where: { id: found.id, venueId, status: "DRAFT" },
        data: {
          status: "SENT",
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + LINK_TTL_MS),
        },
      });
      if (claimed.count === 0) return { ok: false, reason: "already_sent" };
      const row = await tx.eventProposal.findUniqueOrThrow({ where: { id: found.id } });
      await tx.eventRequest.update({ where: { id: requestId }, data: { status: "PROPOSED" } });
      const link = `${resolveManageBaseUrl(process.env)}/p/${token}`;
      return { ok: true, proposal: toWire(row), link };
    });
  },
};
