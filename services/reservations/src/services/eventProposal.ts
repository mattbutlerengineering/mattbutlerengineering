import { createHash, randomBytes } from "node:crypto";
import { tableMaxCovers, takesDepositsIn } from "@mbe/types";
import type {
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
} from "@mbe/types/schemas";
import type { EventProposal, EventRequest } from "../generated/prisma/index.js";
import { resolveManageBaseUrl } from "../config/manage-base-url.js";
import type { ProposalNotice } from "../notifications/big-table-emails.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { EVENT_HOLD_MINUTES, proposalLapsed } from "./event-window.js";
import { cancelPendingEvents } from "./eventAccept.js";

/** A sent proposal's link stops working this long after it goes out. */
const LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Only an open request may have a proposal sent; anything else was closed or already settled. */
const SENDABLE_REQUEST_STATUSES: ReadonlySet<string> = new Set([
  "NEW",
  "PROPOSED",
  "CHANGES_REQUESTED",
]);

export type SaveProposalResult =
  | { ok: true; proposal: EventProposalSummary }
  | {
      ok: false;
      reason:
        | "request_not_found"
        | "invalid_tables"
        | "deposit_exceeds_total"
        | "deposit_currency_unsupported"
        | "already_accepted";
    };

export type SendProposalResult =
  | ({ ok: true; notice: ProposalNotice } & Omit<EventProposalSent, "emailSent">)
  | {
      ok: false;
      reason:
        | "proposal_not_found"
        | "already_accepted"
        | "already_sent"
        | "request_closed"
        | "event_passed"
        | "invalid_tables";
    };

export type ReissueProposalLinkResult =
  | ({ ok: true } & EventProposalSent)
  | {
      ok: false;
      reason:
        | "proposal_not_found"
        | "not_sent"
        | "acceptance_in_progress"
        | "request_closed"
        | "event_passed"
        | "invalid_tables";
    };

/** The one place a public token is hashed; only this digest is ever stored. */
const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

function tableIdsOf(arrangement: unknown): string[] {
  const ids = (arrangement as { tableIds?: unknown } | null)?.tableIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/** A link to an event already under way opens as expired, so none is minted. */
const eventPassed = (
  proposal: EventProposal,
  request: EventRequest & { venue: { ianaTimezone: string } }
): boolean =>
  proposalLapsed(
    // The old link's own expiry is no bar: a new link gets a new one.
    { ...proposal, expiresAt: null, request, venue: request.venue },
    new Date()
  );

function toWire(row: EventProposal): EventProposalSummary {
  return {
    id: row.id,
    requestId: row.requestId,
    tableIds: tableIdsOf(row.arrangement),
    seatCount: row.seatCount,
    startTime: row.startTime,
    endTime: row.endTime,
    menuId: row.menuId,
    pricePerHeadCents: row.pricePerHeadCents,
    minimumSpendCents: row.minimumSpendCents,
    depositCents: row.depositCents,
    status: row.status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    declineNote: row.declineNote,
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
  /** Lists all proposals for an event request, newest first. Null if the request is not in this venue. */
  async listByRequest(venueId: string, requestId: string): Promise<EventProposalSummary[] | null> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const request = await tx.eventRequest.findFirst({
        where: { id: requestId, venueId },
        select: { id: true },
      });
      if (!request) return null;
      const rows = await tx.eventProposal.findMany({
        where: { venueId, requestId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return rows.map(toWire);
    });
  },

  async save(
    venueId: string,
    requestId: string,
    body: EventProposalBody
  ): Promise<SaveProposalResult> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const request = await tx.eventRequest.findFirst({
        where: { id: requestId, venueId },
        include: { venue: { select: { currencyCode: true } } },
      });
      if (!request) return { ok: false, reason: "request_not_found" };
      if (body.depositCents > 0 && !takesDepositsIn(request.venue.currencyCode)) {
        return { ok: false, reason: "deposit_currency_unsupported" };
      }

      // Lock proposals in id order BEFORE the request row to match declineProposal/finalizeEventAccept
      // and eventRequestService.decline lock ordering, serialising saves against concurrent accepts
      // and preventing two concurrent first saves from both creating a draft.
      await tx.$queryRaw`SELECT id FROM event_proposals WHERE request_id = ${requestId} AND venue_id = ${venueId} ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM event_requests WHERE id = ${requestId} FOR UPDATE`;

      const tables = await tx.table.findMany({
        where: { id: { in: body.tableIds }, venueId, isActive: true },
        select: { id: true, capacity: true, maxCovers: true },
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

      if (existing?.eventId) {
        await cancelPendingEvents(
          tx,
          venueId,
          { eventId: existing.eventId },
          "event_proposal_revised"
        );
      }

      const seatCount = tables.reduce((sum, t) => sum + tableMaxCovers(t), 0);
      const terms = {
        arrangement: { tableIds: body.tableIds },
        seatCount,
        startTime: body.startTime ?? null,
        endTime: body.endTime ?? null,
        menuId: body.menuId ?? null,
        pricePerHeadCents: body.pricePerHeadCents ?? null,
        minimumSpendCents: body.minimumSpendCents ?? null,
        depositCents: body.depositCents,
      };
      const row = existing
        ? await tx.eventProposal.update({
            where: { id: existing.id },
            // A revision invalidates any link already sent: the guest must be sent the new terms.
            // Their note stays until then, so staff can read it while revising.
            data: {
              ...terms,
              status: "DRAFT",
              tokenHash: null,
              expiresAt: null,
              eventId: null,
            },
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

      const eventRequest = await tx.eventRequest.findFirst({
        where: { id: requestId, venueId },
        include: { venue: { select: { name: true, ianaTimezone: true } } },
      });
      if (!eventRequest) return { ok: false, reason: "proposal_not_found" };
      if (!SENDABLE_REQUEST_STATUSES.has(eventRequest.status)) {
        return { ok: false, reason: "request_closed" };
      }
      if (eventPassed(found, eventRequest)) return { ok: false, reason: "event_passed" };

      // A table may have been deactivated since the save: never mint a link to one.
      const tableIds = tableIdsOf(found.arrangement);
      const activeTables = await tx.table.findMany({
        where: { id: { in: tableIds }, venueId, isActive: true },
        select: { id: true },
      });
      if (activeTables.length !== tableIds.length) return { ok: false, reason: "invalid_tables" };

      const token = randomBytes(32).toString("base64url");
      // Claim the draft atomically: a replayed or concurrent send matches no row, so only one
      // link is ever minted per revision. Re-sending needs a revision, which resets to DRAFT.
      const claimed = await tx.eventProposal.updateMany({
        where: { id: found.id, venueId, status: "DRAFT" },
        data: {
          status: "SENT",
          declineNote: null,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + LINK_TTL_MS),
        },
      });
      if (claimed.count === 0) return { ok: false, reason: "already_sent" };
      const row = await tx.eventProposal.findUniqueOrThrow({ where: { id: found.id } });
      await tx.eventRequest.update({ where: { id: requestId }, data: { status: "PROPOSED" } });
      const link = `${resolveManageBaseUrl(process.env)}/p/${token}`;
      const notice = {
        guestEmail: eventRequest.guestEmail,
        guestName: eventRequest.guestName,
        venueName: eventRequest.venue.name,
        requestedDate: eventRequest.requestedDate.toISOString().slice(0, 10),
        partySize: eventRequest.partySize,
        locale: eventRequest.locale,
      };
      return { ok: true, proposal: toWire(row), link, notice };
    });
  },

  /**
   * Rotates the public link token for an already-SENT proposal so staff can copy a working link
   * after leaving the page without ever persisting plaintext tokens in the database. Serializes
   * with `FOR UPDATE` and refuses rotation while a guest's active payment hold is in flight.
   */
  async reissueLink(
    venueId: string,
    requestId: string,
    proposalId: string
  ): Promise<ReissueProposalLinkResult> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const found = await tx.eventProposal.findFirst({
        where: { id: proposalId, requestId, venueId },
      });
      if (!found) return { ok: false, reason: "proposal_not_found" };

      await tx.$queryRaw`SELECT id FROM event_proposals WHERE id = ${found.id} FOR UPDATE`;
      const current = await tx.eventProposal.findUniqueOrThrow({ where: { id: found.id } });
      if (current.status !== "SENT") return { ok: false, reason: "not_sent" };

      if (current.eventId) {
        const cutoff = new Date(Date.now() - EVENT_HOLD_MINUTES * 60 * 1000);
        const activeHold = await tx.reservation.findFirst({
          where: {
            venueId,
            eventId: current.eventId,
            status: "PENDING",
            createdAt: { gt: cutoff },
          },
          select: { id: true },
        });
        if (activeHold) return { ok: false, reason: "acceptance_in_progress" };
      }

      const eventRequest = await tx.eventRequest.findFirst({
        where: { id: requestId, venueId },
        include: { venue: { select: { ianaTimezone: true } } },
      });
      if (!eventRequest) return { ok: false, reason: "proposal_not_found" };
      if (!SENDABLE_REQUEST_STATUSES.has(eventRequest.status)) {
        return { ok: false, reason: "request_closed" };
      }
      if (eventPassed(current, eventRequest)) return { ok: false, reason: "event_passed" };

      const tableIds = tableIdsOf(current.arrangement);
      const activeTables = await tx.table.findMany({
        where: { id: { in: tableIds }, venueId, isActive: true },
        select: { id: true },
      });
      if (activeTables.length !== tableIds.length) return { ok: false, reason: "invalid_tables" };

      const token = randomBytes(32).toString("base64url");
      const updated = await tx.eventProposal.updateMany({
        where: { id: current.id, venueId, status: "SENT" },
        data: {
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + LINK_TTL_MS),
        },
      });
      if (updated.count === 0) return { ok: false, reason: "not_sent" };
      const row = await tx.eventProposal.findUniqueOrThrow({ where: { id: current.id } });
      const link = `${resolveManageBaseUrl(process.env)}/p/${token}`;
      return { ok: true, proposal: toWire(row), link };
    });
  },
};
