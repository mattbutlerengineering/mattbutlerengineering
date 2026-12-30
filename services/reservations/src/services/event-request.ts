import type {
  EventPipelineSummary,
  EventRequestBody,
  EventRequestList,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import type { EventRequest, Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { cancelPendingEvents } from "./eventAccept.js";
import { stageBigTableEmail, type AfterCommit } from "./big-table-jobs.js";
import { venueLocalDateString } from "./slot-rules.js";

/** A repeat of the same submission inside this window is a double-click, not a second request. */
const DEDUPE_WINDOW_MS = 60_000;

/** Fallback midpoint estimates, in whole units of the venue's currency, before any proposal. */
const BUDGET_BAND_ESTIMATE: Readonly<Record<string, number>> = {
  under_1k: 750,
  "1k_to_2_5k": 1_750,
  "2_5k_to_5k": 3_750,
  over_5k: 6_000,
};

/** Minor units in one unit of `currency`: 100 for USD, 1 for JPY, 1000 for KWD. */
function minorUnitsPerUnit(currency: string): number {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
}

export interface CreateEventRequestInput extends EventRequestBody {
  venueId: string;
}

export interface EventRequestCreated {
  request: { id: string; status: "NEW" };
  /** False when an identical submission moments ago already stored the row. */
  created: boolean;
}

export interface ListEventRequestsOptions {
  status?: EventRequestStatus;
  page: number;
  pageSize: number;
}

export type DeclineRequestResult =
  | { ok: true; request: EventRequestSummary }
  | { ok: false; reason: "not_found" | "already_accepted" };

/** Statuses of a request nobody has settled: past its date, it reads as EXPIRED (#14853). */
const OPEN_STATUSES: readonly EventRequestStatus[] = ["NEW", "PROPOSED", "CHANGES_REQUESTED"];

const isOpen = (status: EventRequestStatus): boolean => OPEN_STATUSES.includes(status);

/** Today's date at the venue, as `requestedDate` stores one: midnight UTC. */
async function venueToday(tx: Prisma.TransactionClient, venueId: string, now: Date): Promise<Date> {
  const venue = await tx.venue.findUnique({
    where: { id: venueId },
    select: { ianaTimezone: true },
  });
  const today = venueLocalDateString(now, venue?.ianaTimezone ?? "UTC");
  return new Date(`${today}T00:00:00.000Z`);
}

/** The rows that read as `status` today: expiry is worked out, not stored. */
function whereStatus(status: EventRequestStatus, today: Date): Prisma.EventRequestWhereInput {
  if (isOpen(status)) return { status, requestedDate: { gte: today } };
  if (status !== "EXPIRED") return { status };
  return {
    OR: [{ status }, { status: { in: [...OPEN_STATUSES] }, requestedDate: { lt: today } }],
  };
}

const toWireOn = (row: EventRequest, today: Date): EventRequestSummary => ({
  ...toWire(row),
  ...(isOpen(row.status) && row.requestedDate < today ? { status: "EXPIRED" } : {}),
});

function toWire(row: EventRequest): EventRequestSummary {
  return {
    id: row.id,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestPhone: row.guestPhone,
    partySize: row.partySize,
    requestedDate: row.requestedDate.toISOString().slice(0, 10),
    startTime: row.startTime,
    endTime: row.endTime,
    occasion: row.occasion,
    budgetBand: row.budgetBand,
    notes: row.notes,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function estimateRequestRevenueCents(
  row: {
    partySize: number;
    budgetBand: string | null;
    proposals: Array<{ pricePerHeadCents: number | null; minimumSpendCents: number | null }>;
  },
  minorPerUnit: number
): number {
  const latest = row.proposals[0];
  if (latest) {
    const proposalTotal = Math.max(
      (latest.pricePerHeadCents ?? 0) * row.partySize,
      latest.minimumSpendCents ?? 0
    );
    if (proposalTotal > 0) return proposalTotal;
  }
  return row.budgetBand ? (BUDGET_BAND_ESTIMATE[row.budgetBand] ?? 0) * minorPerUnit : 0;
}

/**
 * The Big Table (#11562): a guest's request for a party larger than the venue maximum.
 * Runs in the venue's RLS context; the caller resolves `venueId` from the slug.
 */
export const eventRequestService = {
  async create(input: CreateEventRequestInput): Promise<EventRequestCreated> {
    const { venueId, requestedDate, guestEmail: rawEmail, ...rest } = input;
    const guestEmail = rawEmail.trim().toLowerCase();
    const date = new Date(`${requestedDate}T00:00:00.000Z`);

    return inVenueTransaction(prisma, venueId, async (tx) => {
      // No unique key can express "same submission within seconds", so concurrent
      // double-clicks serialize on a transaction-scoped lock before the lookup.
      const lockKey = `event-request:${venueId}:${guestEmail}:${requestedDate}:${rest.partySize}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const existing = await tx.eventRequest.findFirst({
        where: {
          venueId,
          guestEmail,
          requestedDate: date,
          partySize: rest.partySize,
          createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
        },
        select: { id: true, status: true },
      });
      if (existing) return { request: { id: existing.id, status: "NEW" }, created: false };

      const row = await tx.eventRequest.create({
        data: { venueId, guestEmail, requestedDate: date, ...rest },
        select: { id: true, status: true },
      });
      return { request: { id: row.id, status: "NEW" }, created: true };
    });
  },

  /** Staff-entered event inquiry (phone/email lead): skips the public maxPartySize check. */
  async createByStaff(input: CreateEventRequestInput): Promise<EventRequestSummary> {
    const { venueId, requestedDate, guestEmail: rawEmail, ...rest } = input;
    const guestEmail = rawEmail.trim().toLowerCase();
    const date = new Date(`${requestedDate}T00:00:00.000Z`);

    const row = await inVenueTransaction(prisma, venueId, (tx) =>
      tx.eventRequest.create({
        data: { venueId, guestEmail, requestedDate: date, ...rest },
      })
    );
    return toWire(row);
  },

  /** The owner inbox: the venue's requests, newest first, one page at a time. */
  async list(
    venueId: string,
    options: ListEventRequestsOptions,
    now: Date = new Date()
  ): Promise<EventRequestList> {
    const { status, page, pageSize } = options;
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const today = await venueToday(tx, venueId, now);
      const where = { venueId, ...(status && whereStatus(status, today)) };
      const [rows, total] = await Promise.all([
        tx.eventRequest.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.eventRequest.count({ where }),
      ]);
      return { data: rows.map((row) => toWireOn(row, today)), meta: { page, pageSize, total } };
    });
  },

  /** Null for an unknown id and for another venue's id alike, so existence never leaks. */
  async getById(
    venueId: string,
    id: string,
    now: Date = new Date()
  ): Promise<EventRequestSummary | null> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const row = await tx.eventRequest.findFirst({ where: { id, venueId } });
      return row ? toWireOn(row, await venueToday(tx, venueId, now)) : null;
    });
  },

  /** Requests still awaiting the owner's response: the nav entry's unread count. */
  async countNew(venueId: string, now: Date = new Date()): Promise<number> {
    return inVenueTransaction(prisma, venueId, async (tx) =>
      tx.eventRequest.count({
        where: { venueId, ...whereStatus("NEW", await venueToday(tx, venueId, now)) },
      })
    );
  },

  /** Venue-wide Big Table pipeline revenue summary (`NEW`, `PROPOSED`, `ACCEPTED`) in the currency's minor units. */
  async pipeline(venueId: string, now: Date = new Date()): Promise<EventPipelineSummary> {
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const today = await venueToday(tx, venueId, now);
      const rows = await tx.eventRequest.findMany({
        where: {
          venueId,
          OR: [
            { status: { in: [...OPEN_STATUSES] }, requestedDate: { gte: today } },
            { status: "ACCEPTED" },
          ],
        },
        select: {
          status: true,
          partySize: true,
          budgetBand: true,
          proposals: {
            where: { status: { notIn: ["DECLINED", "EXPIRED"] } },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { pricePerHeadCents: true, minimumSpendCents: true, eventId: true },
          },
        },
      });

      // Cancelling an event's tables leaves its request ACCEPTED (#15124).
      const eventIds = rows.flatMap((row) =>
        row.status === "ACCEPTED" ? (row.proposals[0]?.eventId ?? []) : []
      );
      const booked = eventIds.length
        ? await tx.reservation.findMany({
            where: {
              venueId,
              eventId: { in: eventIds },
              status: { in: ["CONFIRMED", "COMPLETED"] },
            },
            distinct: ["eventId"],
            select: { eventId: true },
          })
        : [];
      const bookedEvents = new Set(booked.map((row) => row.eventId));

      const venue = await tx.venue.findUnique({
        where: { id: venueId },
        select: { currencyCode: true },
      });
      const minorPerUnit = minorUnitsPerUnit(venue?.currencyCode ?? "USD");

      const summary: EventPipelineSummary = {
        newCount: 0,
        newRevenueCents: 0,
        proposedCount: 0,
        proposedRevenueCents: 0,
        acceptedCount: 0,
        acceptedRevenueCents: 0,
        totalRevenueCents: 0,
      };

      for (const row of rows) {
        const eventId = row.proposals[0]?.eventId;
        if (row.status === "ACCEPTED" && eventId && !bookedEvents.has(eventId)) continue;
        const revenue = estimateRequestRevenueCents(row, minorPerUnit);
        if (row.status === "NEW") {
          summary.newCount += 1;
          summary.newRevenueCents += revenue;
        } else if (row.status === "PROPOSED" || row.status === "CHANGES_REQUESTED") {
          summary.proposedCount += 1;
          summary.proposedRevenueCents += revenue;
        } else if (row.status === "ACCEPTED") {
          summary.acceptedCount += 1;
          summary.acceptedRevenueCents += revenue;
        }
        summary.totalRevenueCents += revenue;
      }

      return summary;
    });
  },

  /** Declines an event request and any open proposals attached to it (releasing live holds). */
  async decline(venueId: string, id: string, now = new Date()): Promise<DeclineRequestResult> {
    let afterCommit: AfterCommit | undefined;
    const result = await inVenueTransaction(
      prisma,
      venueId,
      async (tx): Promise<DeclineRequestResult> => {
        const existing = await tx.eventRequest.findFirst({ where: { id, venueId } });
        if (!existing) return { ok: false, reason: "not_found" };
        // Lock proposals in id order BEFORE the request row to match declineProposal/finalizeEventAccept
        // lock ordering and avoid opposite-order deadlocks.
        await tx.$queryRaw`SELECT id FROM event_proposals WHERE request_id = ${id} AND venue_id = ${venueId} ORDER BY id FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM event_requests WHERE id = ${id} FOR UPDATE`;
        const current = await tx.eventRequest.findUniqueOrThrow({ where: { id } });

        if (current.status === "ACCEPTED") return { ok: false, reason: "already_accepted" };
        if (current.status === "DECLINED") return { ok: true, request: toWire(current) };

        const openProposals = await tx.eventProposal.findMany({
          where: { venueId, requestId: id, status: { in: ["DRAFT", "SENT", "CHANGES_REQUESTED"] } },
          select: { id: true, eventId: true },
        });
        const eventIds = openProposals
          .map((p) => p.eventId)
          .filter((eid): eid is string => Boolean(eid));
        if (eventIds.length > 0) {
          await cancelPendingEvents(tx, venueId, { eventId: { in: eventIds } }, "event_declined");
        }

        if (openProposals.length > 0) {
          await tx.eventProposal.updateMany({
            where: { venueId, requestId: id, id: { in: openProposals.map((p) => p.id) } },
            data: { status: "DECLINED", eventId: null },
          });
        }

        const updated = await tx.eventRequest.update({
          where: { id },
          data: { status: "DECLINED" },
        });
        // Once the date has passed the request had expired: the guest needs no answer about it.
        if (current.requestedDate >= (await venueToday(tx, venueId, now))) {
          afterCommit = await stageBigTableEmail(tx, "request-declined", venueId, id);
        }
        return { ok: true, request: toWire(updated) };
      }
    );
    await afterCommit?.();
    return result;
  },
};
