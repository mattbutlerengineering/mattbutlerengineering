import type {
  EventRequestBody,
  EventRequestList,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import type { EventRequest } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** A repeat of the same submission inside this window is a double-click, not a second request. */
const DEDUPE_WINDOW_MS = 60_000;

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

function toWire(row: EventRequest): EventRequestSummary {
  return {
    id: row.id,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestPhone: row.guestPhone,
    partySize: row.partySize,
    requestedDate: row.requestedDate.toISOString().slice(0, 10),
    occasion: row.occasion,
    budgetBand: row.budgetBand,
    notes: row.notes,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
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

  /** The owner inbox: the venue's requests, newest first, one page at a time. */
  async list(venueId: string, options: ListEventRequestsOptions): Promise<EventRequestList> {
    const { status, page, pageSize } = options;
    const where = status ? { venueId, status } : { venueId };
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const [rows, total] = await Promise.all([
        tx.eventRequest.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.eventRequest.count({ where }),
      ]);
      return { data: rows.map(toWire), meta: { page, pageSize, total } };
    });
  },

  /** Null for an unknown id and for another venue's id alike, so existence never leaks. */
  async getById(venueId: string, id: string): Promise<EventRequestSummary | null> {
    const row = await inVenueTransaction(prisma, venueId, (tx) =>
      tx.eventRequest.findFirst({ where: { id, venueId } })
    );
    return row ? toWire(row) : null;
  },

  /** Requests still awaiting the owner's response: the nav entry's unread count. */
  async countNew(venueId: string): Promise<number> {
    return inVenueTransaction(prisma, venueId, (tx) =>
      tx.eventRequest.count({ where: { venueId, status: "NEW" } })
    );
  },
};
