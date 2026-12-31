import { randomUUID } from "node:crypto";
import { depositIn, tableMaxCovers, type EventHoldReleaseReason } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import type { PaymentsPort } from "../transitions/ports.js";
import type { DepositService } from "./deposit.js";
import { StripeOperationError } from "./stripe.js";
import { acceptedTermsOf } from "./accepted-event-terms.js";
import { prisma } from "./database.js";
import {
  answerClosed,
  EVENT_HOLD_MINUTES,
  eventWindow,
  proposalLapsed,
  resolveEventTimePair,
} from "./event-window.js";
import { resolveGuestLink } from "./guest-link.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { resolveProposalVenueId, hashProposalToken, TOKEN_PATTERN } from "./public-proposal.js";
import { recordReservationEvent, toEventState, SYSTEM_ACTOR } from "./reservation-events.js";
import {
  TABLE_FREE_STATUSES,
  activeHoldWindow,
  overlapWindow,
  serviceDayConflictWindow,
} from "./slot-rules.js";
import { tableAdvisoryLockSql, venueShareLockSql } from "./book-slot.js";
import { runWithVenueContext } from "./venue-context-store.js";
import {
  stageBigTableEmail,
  stageEventAccepted,
  stageEventHoldExpiry,
  type AfterCommit,
} from "./big-table-jobs.js";

const HOLD_MS = EVENT_HOLD_MINUTES * 60 * 1000;

export type AcceptOutcome =
  | { kind: "missing" }
  | { kind: "expired" }
  | { kind: "conflict" }
  | { kind: "accepted" }
  | { kind: "payment_unavailable" }
  | {
      kind: "payment_required";
      clientSecret: string;
      depositId: string;
      amountCents: number;
      currency: string;
    };

export type DeclineOutcome =
  | { kind: "missing" }
  | { kind: "expired" }
  | { kind: "conflict" }
  | { kind: "declined" }
  | { kind: "changes_requested" };

export interface AcceptDeps {
  payments: PaymentsPort;
  deposits: DepositService;
  /** Pause between retries of a transient Stripe failure; tests pass 0. */
  retryDelayMs?: number;
}

/** Narrow logger shape; `app.ts` wires the real one at bootstrap (like the deposit service). */
export interface EventAcceptLogger {
  error(details: object, msg: string): void;
  warn(details: object, msg: string): void;
}

let logger: EventAcceptLogger = { error: () => undefined, warn: () => undefined };

export function setEventAcceptLogger(next: EventAcceptLogger): void {
  logger = next;
}

const STRIPE_ATTEMPTS = 3;
const STRIPE_RETRY_DELAY_MS = 250;

type HoldOutcome =
  | Exclude<AcceptOutcome, { kind: "payment_unavailable" | "payment_required" }>
  | {
      kind: "held";
      venueId: string;
      eventId: string;
      anchorReservationId: string;
      depositCents: number;
      currency: string;
      /** True when this call made the hold; a replay of a live earlier attempt is shared, not ours to release. */
      created: boolean;
    };

type SeatedTable = Parameters<typeof tableMaxCovers>[0];

/**
 * Guests spread over the arrangement: each table to its usual seats in turn, then up to the most
 * it takes (#14538). Every table starts with one guest, so a spare table adds none to the total
 * (#15483). Staff may send fewer seats than the party, so the last table takes everyone left
 * (#14521).
 */
function splitParty(partySize: number, tables: readonly SeatedTable[]): number[] {
  const sizes = tables.map(() => 1);
  let left = Math.max(0, partySize - tables.length);
  const fillTo = (limitOf: (table: SeatedTable) => number) => {
    for (const [i, table] of tables.entries()) {
      const take = Math.min(left, Math.max(0, limitOf(table) - sizes[i]!));
      sizes[i]! += take;
      left -= take;
    }
  };
  fillTo((table) => Math.min(table.capacity, tableMaxCovers(table)));
  fillTo(tableMaxCovers);
  return sizes.map((size, i) => (i === sizes.length - 1 ? size + left : size));
}

function tableIdsOf(arrangement: unknown): string[] {
  const ids = (arrangement as { tableIds?: unknown } | null)?.tableIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/** Cancels the PENDING reservations of events whose deposit was never paid, freeing their tables. */
export async function cancelPendingEvents(
  tx: Prisma.TransactionClient,
  venueId: string,
  where: Prisma.ReservationWhereInput,
  reason: EventHoldReleaseReason
): Promise<string[]> {
  const seeds = await tx.reservation.findMany({
    where: { venueId, eventId: { not: null }, status: "PENDING", ...where },
  });
  // An event is all or nothing: one stale table releases its siblings too.
  const seedEventIds = [...new Set(seeds.map((r) => r.eventId).filter((id): id is string => !!id))];
  const rows =
    seedEventIds.length === 0
      ? []
      : await tx.reservation.findMany({
          where: { venueId, eventId: { in: seedEventIds }, status: "PENDING" },
        });
  const cancelled: typeof rows = [];
  for (const row of rows) {
    // Only while still unpaid: a payment may have confirmed it since the read above.
    const { count } = await tx.reservation.updateMany({
      where: { id: row.id, status: "PENDING" },
      data: { status: "CANCELLED", cancellationReason: reason },
    });
    if (count === 0) continue;
    cancelled.push(row);
    await recordReservationEvent(tx, {
      reservationId: row.id,
      venueId,
      kind: "cancelled",
      actor: SYSTEM_ACTOR,
      from: toEventState(row),
      to: toEventState({ ...row, status: "CANCELLED" }),
    });
  }
  const eventIds = [...new Set(cancelled.map((r) => r.eventId).filter((id): id is string => !!id))];
  if (eventIds.length > 0) {
    await tx.eventProposal.updateMany({
      where: { venueId, eventId: { in: eventIds }, status: "SENT" },
      data: { eventId: null },
    });
  }
  return eventIds;
}

/** Locks the tables in id order (so two events never deadlock) and reports whether any is taken. */
async function anyTableTaken(
  tx: Prisma.TransactionClient,
  tableIds: string[],
  date: Date,
  window: { startTime: Date; endTime: Date },
  now: Date
): Promise<boolean> {
  const { startTime, endTime } = window;
  const serviceDays = serviceDayConflictWindow(date);
  for (const tableId of [...tableIds].sort()) {
    await tx.$executeRaw(tableAdvisoryLockSql(tableId));
  }
  const tableConflictWhere = {
    OR: [
      { tableId: { in: tableIds } },
      { combination: { members: { some: { tableId: { in: tableIds } } } } },
    ],
  };
  const booked = await tx.reservation.findFirst({
    where: {
      ...tableConflictWhere,
      date: serviceDays,
      status: { notIn: [...TABLE_FREE_STATUSES] },
      ...overlapWindow(startTime, endTime),
    },
    select: { id: true },
  });
  if (booked) return true;
  const held = await tx.reservationHold.findFirst({
    where: {
      ...tableConflictWhere,
      date: serviceDays,
      expiresAt: activeHoldWindow(now),
      ...overlapWindow(startTime, endTime),
    },
    select: { id: true },
  });
  return held != null;
}

/**
 * The requester's existing guest profile, as web and staff bookings link one (#15293). Read before
 * the transaction, so no second connection is taken while it holds locks. A failed lookup must not
 * stop a guest accepting: the tables are then held without a profile.
 */
async function requesterGuestId(venueId: string, tokenHash: string): Promise<string | null> {
  try {
    return await runWithVenueContext(venueId, async () => {
      const found = await prisma.eventProposal.findFirst({
        where: { tokenHash, venueId },
        select: { request: { select: { guestEmail: true, guestPhone: true } } },
      });
      if (!found) return null;
      const link = await resolveGuestLink({
        venueId,
        guestEmail: found.request.guestEmail,
        guestPhone: found.request.guestPhone,
      });
      return link.ok ? link.guestId : null;
    });
  } catch (err) {
    logger.warn({ venueId, err }, "guest profile lookup failed for an accepted proposal");
    return null;
  }
}

/**
 * Step one of accepting: under one transaction and the per-table advisory locks, hold every
 * arrangement table as a linked PENDING reservation sharing an `eventId`. All or nothing.
 * Concurrent or repeated accepts serialise on the proposal row, so a replay finds the live
 * attempt instead of making a second set.
 */
async function holdTables(token: string, now: Date): Promise<HoldOutcome> {
  if (!TOKEN_PATTERN.test(token)) return { kind: "missing" };
  const tokenHash = hashProposalToken(token);
  const venueId = await resolveProposalVenueId(tokenHash);
  if (!venueId) return { kind: "missing" };
  const guestId = await requesterGuestId(venueId, tokenHash);

  let afterCommit: AfterCommit | undefined;
  const outcome = await inVenueTransaction(prisma, venueId, async (tx): Promise<HoldOutcome> => {
    // Venue row first, as in bookSlot: a closure command CASes that row and then takes table
    // locks, so taking it after any row or table lock here could deadlock against it (#15065).
    await tx.$executeRaw(venueShareLockSql(venueId));
    const found = await tx.eventProposal.findFirst({ where: { tokenHash, venueId } });
    if (!found) return { kind: "missing" };
    await tx.$queryRaw`SELECT id FROM event_proposals WHERE id = ${found.id} FOR UPDATE`;
    const proposal = await tx.eventProposal.findUniqueOrThrow({
      where: { id: found.id },
      include: { request: true, venue: { select: { currencyCode: true, ianaTimezone: true } } },
    });

    if (proposal.status === "ACCEPTED") return { kind: "accepted" };
    if (proposal.status !== "SENT" || (await answerClosed(tx, venueId, proposal, now))) {
      return { kind: "expired" };
    }

    const tableIds = tableIdsOf(proposal.arrangement);
    if (tableIds.length === 0) return { kind: "conflict" };
    const currency = proposal.venue.currencyCode.toLowerCase();
    // A proposal saved before may still carry one (#15104).
    const depositCents = depositIn(currency, proposal.depositCents);
    if (depositCents !== proposal.depositCents) {
      await tx.eventProposal.update({ where: { id: proposal.id }, data: { depositCents } });
    }
    const cutoff = new Date(now.getTime() - HOLD_MS);

    if (proposal.eventId) {
      const live = await tx.reservation.findMany({
        where: { venueId, eventId: proposal.eventId, status: "PENDING", createdAt: { gt: cutoff } },
        orderBy: { id: "asc" },
      });
      const anchor = live[0];
      if (anchor && live.length === tableIds.length) {
        return holdResult(venueId, proposal.eventId, anchor.id, depositCents, currency, false);
      }
      // Only a complete hold may outlast the event's start; a broken one is not made again.
      if (proposalLapsed(proposal, now)) return { kind: "expired" };
      await cancelPendingEvents(tx, venueId, { eventId: proposal.eventId }, "event_hold_expired");
    }

    // Abandoned holds of other guests free their tables here, before we look for conflicts.
    await cancelPendingEvents(
      tx,
      venueId,
      { tableId: { in: tableIds }, createdAt: { lte: cutoff } },
      "event_hold_expired"
    );

    const tables = await tx.table.findMany({
      where: { id: { in: tableIds }, venueId, isActive: true },
      select: { id: true, capacity: true, maxCovers: true },
    });
    if (tables.length !== tableIds.length) return { kind: "conflict" };

    const timePair = resolveEventTimePair(proposal, proposal.request);
    const window = eventWindow(proposal.request.requestedDate, {
      ...timePair,
      ianaTimezone: proposal.venue.ianaTimezone,
    });
    if (await anyTableTaken(tx, tableIds, proposal.request.requestedDate, window, now)) {
      return { kind: "conflict" };
    }

    const ordered = tableIds.map((id) => tables.find((t) => t.id === id)!);
    const sizes = splitParty(proposal.request.partySize, ordered);
    const eventId = `evt_${randomUUID()}`;
    const { startTime, endTime } = window;
    for (const [i, table] of ordered.entries()) {
      const created = await tx.reservation.create({
        data: {
          date: proposal.request.requestedDate,
          startTime,
          endTime,
          partySize: sizes[i]!,
          status: "PENDING",
          tableId: table.id,
          venueId,
          eventId,
          source: "event_proposal",
          ...(guestId ? { guestId } : {}),
          guestName: proposal.request.guestName,
          guestEmail: proposal.request.guestEmail,
          guestPhone: proposal.request.guestPhone,
          notes: `Big Table event (${tableIds.length} tables)`,
          locale: proposal.request.locale,
        },
      });
      await recordReservationEvent(tx, {
        reservationId: created.id,
        venueId,
        kind: "created",
        actor: SYSTEM_ACTOR,
        from: null,
        to: toEventState(created),
      });
    }
    await tx.eventProposal.update({ where: { id: proposal.id }, data: { eventId } });
    // The anchor is the lowest id by the database's own ordering, the same query a replay uses.
    const anchor = await tx.reservation.findMany({
      where: { venueId, eventId },
      orderBy: { id: "asc" },
      take: 1,
    });
    afterCommit = await stageEventHoldExpiry(tx, venueId, eventId);
    return holdResult(venueId, eventId, anchor[0]!.id, depositCents, currency, true);
  });
  await afterCommit?.();
  return outcome;
}

function holdResult(
  venueId: string,
  eventId: string,
  anchorReservationId: string,
  depositCents: number,
  currency: string,
  created: boolean
): HoldOutcome {
  return { kind: "held", venueId, eventId, anchorReservationId, depositCents, currency, created };
}

/** Frees every unpaid hold of one event and leaves its proposal open to accept again. */
export async function releaseEventHold(
  venueId: string,
  eventId: string,
  reason: EventHoldReleaseReason = "event_deposit_failed"
): Promise<void> {
  await inVenueTransaction(prisma, venueId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM event_proposals WHERE event_id = ${eventId} FOR UPDATE`;
    await cancelPendingEvents(tx, venueId, { eventId }, reason);
  });
}

export type FinalizeOutcome = "accepted" | "lost";

/**
 * The deposit is settled: confirm every table and mark the proposal ACCEPTED. Idempotent, so the
 * webhook and an accept replay (in either order) reach the same state. `lost` means the hold was
 * released before the money arrived; the caller must give the deposit back.
 */
export async function finalizeEventAccept(
  venueId: string,
  eventId: string
): Promise<FinalizeOutcome> {
  let afterCommit: AfterCommit | undefined;
  const outcome = await inVenueTransaction(
    prisma,
    venueId,
    async (tx): Promise<FinalizeOutcome> => {
      const proposal = await tx.eventProposal.findFirst({ where: { venueId, eventId } });
      if (!proposal) return "lost";
      await tx.$queryRaw`SELECT id FROM event_proposals WHERE id = ${proposal.id} FOR UPDATE`;
      const current = await tx.eventProposal.findUniqueOrThrow({ where: { id: proposal.id } });
      // A repeat stages the same job ids, which is a no-op for any already queued.
      if (current.status === "ACCEPTED") {
        afterCommit = await stageEventAccepted(tx, venueId, eventId, current.id);
        return "accepted";
      }
      if (current.status !== "SENT" || current.eventId !== eventId) return "lost";

      const rows = await tx.reservation.findMany({ where: { venueId, eventId } });
      if (rows.length === 0 || rows.some((r) => r.status !== "PENDING")) return "lost";
      for (const row of rows) {
        await tx.reservation.update({ where: { id: row.id }, data: { status: "CONFIRMED" } });
        await recordReservationEvent(tx, {
          reservationId: row.id,
          venueId,
          kind: "status_changed",
          actor: SYSTEM_ACTOR,
          from: toEventState(row),
          to: toEventState({ ...row, status: "CONFIRMED" }),
        });
      }
      const venue = await tx.venue.findUnique({
        where: { id: venueId },
        select: {
          freeCancellationHours: true,
          lateCancellationFeePercent: true,
          noShowFeePercent: true,
        },
      });
      await tx.eventProposal.update({
        where: { id: proposal.id },
        data: {
          status: "ACCEPTED",
          acceptedAt: new Date(),
          acceptedTerms: acceptedTermsOf(venue),
        },
      });
      await tx.eventRequest.update({
        where: { id: proposal.requestId },
        data: { status: "ACCEPTED" },
      });
      afterCommit = await stageEventAccepted(tx, venueId, eventId, proposal.id);
      return "accepted";
    }
  );
  await afterCommit?.();
  return outcome;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const isTransient = (error: unknown): boolean =>
  error instanceof StripeOperationError && error.isRetriable;

/**
 * Creates the immediate-capture intent (`captureMethod: "automatic"`), retrying transient Stripe
 * errors; the idempotency key makes a retry safe. Advance private events booked weeks ahead would
 * otherwise hit Stripe's 7-day manual-authorization expiry (#12878).
 */
async function createIntentWithRetry(
  held: Extract<HoldOutcome, { kind: "held" }>,
  deps: AcceptDeps
) {
  const { eventId, anchorReservationId, depositCents, currency } = held;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await deps.payments.createPaymentIntent({
        amountCents: depositCents,
        currency,
        reservationId: anchorReservationId,
        captureMethod: "automatic",
        metadata: { eventId },
        // Same intent on every replay (key = event + amount): a double click never charges twice.
        idempotencyKey: `${eventId}:paymentIntent:${depositCents}`,
      });
    } catch (error) {
      if (!isTransient(error) || attempt >= STRIPE_ATTEMPTS) throw error;
      logger.warn(
        { eventId, attempt, ...errorFields(error) },
        "Event deposit intent failed; retrying"
      );
      await sleep((deps.retryDelayMs ?? STRIPE_RETRY_DELAY_MS) * attempt);
    }
  }
}

/** Loggable facts about an error: never the message body of a Stripe error (it can echo request data). */
function errorFields(error: unknown): { stripeType?: string; code?: string; name?: string } {
  if (error instanceof StripeOperationError) {
    return { stripeType: error.stripeType, code: error.code };
  }
  return { name: error instanceof Error ? error.name : typeof error };
}

/** Starts (or replays) the immediate-capture deposit for the held event and returns what the page needs. */
async function startDeposit(
  held: Extract<HoldOutcome, { kind: "held" }>,
  deps: AcceptDeps
): Promise<AcceptOutcome> {
  const { eventId, anchorReservationId, depositCents, currency, venueId } = held;
  try {
    const intent = await createIntentWithRetry(held, deps);
    const deposit =
      (await deps.deposits.getByReservationId(anchorReservationId)) ??
      (await deps.deposits
        .create({
          reservationId: anchorReservationId,
          amountCents: depositCents,
          currency,
          stripePaymentIntentId: intent.id,
        })
        .catch(async (error: unknown) => {
          // A concurrent replay created it first (reservationId is unique).
          const existing = await deps.deposits.getByReservationId(anchorReservationId);
          if (!existing) throw error;
          return existing;
        }));
    return {
      kind: "payment_required",
      clientSecret: intent.clientSecret!,
      depositId: deposit.id,
      amountCents: depositCents,
      currency,
    };
  } catch (error) {
    logger.error(
      { eventId, venueId, created: held.created, phase: "deposit", ...errorFields(error) },
      "Event deposit could not be started"
    );
    // Only a hold this call made is ours to free; a live hold from an earlier attempt is shared.
    if (held.created) {
      try {
        await releaseEventHold(venueId, eventId);
      } catch (releaseError) {
        // The 15-minute expiry still frees the tables; never turn a 502 into a 500.
        logger.error(
          { eventId, venueId, phase: "release", ...errorFields(releaseError) },
          "Releasing the event hold failed; it will lapse on its own"
        );
      }
    }
    return { kind: "payment_unavailable" };
  }
}

/**
 * The Big Table (#11814): a guest accepts a sent proposal. Tables are held first (409 when any
 * is taken, nothing written, no Stripe call); the proposal becomes ACCEPTED only once the
 * deposit is captured/held, via {@link finalizeEventAccept}. A free (zero-deposit) proposal finalizes now.
 */
export async function acceptProposal(
  token: string,
  deps: AcceptDeps,
  now: Date = new Date()
): Promise<AcceptOutcome> {
  const held = await holdTables(token, now);
  if (held.kind !== "held") return held;

  return runWithVenueContext(held.venueId, async () => {
    if (held.depositCents <= 0) {
      return (await finalizeEventAccept(held.venueId, held.eventId)) === "accepted"
        ? { kind: "accepted" }
        : { kind: "conflict" };
    }
    const outcome = await startDeposit(held, deps);
    if (outcome.kind !== "payment_required") return outcome;

    // The webhook may have landed before this replay: settle without waiting for another event.
    const deposit = await deps.deposits.getByReservationId(held.anchorReservationId);
    if (deposit?.status === "held" || deposit?.status === "applied") {
      const settled = await finalizeEventAccept(held.venueId, held.eventId);
      if (settled === "accepted") return { kind: "accepted" };
      // Hold lapsed/cancelled between holdTables and finalizeEventAccept: return the funds
      // rather than falsely reporting ACCEPTED.
      if (deposit.status === "applied" && deps.deposits.refundCaptured) {
        await deps.deposits.refundCaptured(deposit.id);
      } else {
        await deps.deposits.refund(deposit.id);
      }
      return { kind: "conflict" };
    }
    return outcome;
  });
}

/**
 * Guest declines or requests changes on a sent proposal (#12878). Token-scoped: releases any
 * live pending holds, marks both the proposal and its request DECLINED (or CHANGES_REQUESTED), and
 * records the optional guest note for the venue operator.
 */
export async function declineProposal(
  token: string,
  note?: string,
  now: Date = new Date(),
  { requestChanges = false }: { requestChanges?: boolean } = {}
): Promise<DeclineOutcome> {
  if (!TOKEN_PATTERN.test(token)) return { kind: "missing" };
  const tokenHash = hashProposalToken(token);
  const venueId = await resolveProposalVenueId(tokenHash);
  if (!venueId) return { kind: "missing" };

  let afterCommit: AfterCommit | undefined;
  const outcome = await inVenueTransaction(prisma, venueId, async (tx): Promise<DeclineOutcome> => {
    const found = await tx.eventProposal.findFirst({ where: { tokenHash, venueId } });
    if (!found) return { kind: "missing" };
    await tx.$queryRaw`SELECT id FROM event_proposals WHERE id = ${found.id} FOR UPDATE`;
    const proposal = await tx.eventProposal.findUniqueOrThrow({
      where: { id: found.id },
      include: { request: true, venue: { select: { ianaTimezone: true } } },
    });

    if (proposal.status === "DECLINED") return { kind: "declined" };
    if (proposal.status === "CHANGES_REQUESTED") return { kind: "changes_requested" };
    if (proposal.status === "ACCEPTED") return { kind: "conflict" };
    if (proposal.status !== "SENT" || (await answerClosed(tx, venueId, proposal, now))) {
      return { kind: "expired" };
    }

    if (proposal.eventId) {
      await cancelPendingEvents(tx, venueId, { eventId: proposal.eventId }, "event_declined");
    }

    const trimmedNote = note?.trim();
    const status = requestChanges ? "CHANGES_REQUESTED" : "DECLINED";
    await tx.eventProposal.update({
      where: { id: proposal.id },
      data: {
        status,
        eventId: null,
        declineNote: trimmedNote ? trimmedNote : null,
      },
    });
    await tx.eventRequest.update({
      where: { id: proposal.requestId },
      data: { status },
    });
    if (requestChanges) {
      // A revision reuses this row, so each link's answer needs its own job.
      const round = tokenHash.slice(0, 12);
      afterCommit = await stageBigTableEmail(tx, "changes-requested", venueId, proposal.id, round);
      return { kind: "changes_requested" };
    }
    afterCommit = await stageBigTableEmail(tx, "declined", venueId, proposal.id);
    return { kind: "declined" };
  });
  await afterCommit?.();
  return outcome;
}

async function eventOf(
  reservationId: string
): Promise<{ venueId: string; eventId: string } | null> {
  const row = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: { venueId: true, eventId: true },
  });
  return row?.venueId && row.eventId ? { venueId: row.venueId, eventId: row.eventId } : null;
}

/**
 * Webhook side, deposit settled (authorized or immediately captured): finalize the event. If its
 * holds were released first the money has nothing to pay for, so the payment is returned rather
 * than kept (refunded via Stripe Refunds for immediate captures, or authorization cancelled).
 */
export async function onEventDepositHeld(
  deposit: { id: string; reservationId: string; captured?: boolean },
  deposits: Pick<DepositService, "refund"> & Partial<Pick<DepositService, "refundCaptured">>
): Promise<void> {
  const event = await eventOf(deposit.reservationId);
  if (!event) return;
  if ((await finalizeEventAccept(event.venueId, event.eventId)) === "lost") {
    if (deposit.captured && deposits.refundCaptured) {
      await deposits.refundCaptured(deposit.id);
    } else {
      await deposits.refund(deposit.id);
    }
  }
}

/** Webhook side, deposit failed or its intent cancelled: free the held tables. */
export async function onEventDepositFailed(deposit: { reservationId: string }): Promise<void> {
  const event = await eventOf(deposit.reservationId);
  if (event) await releaseEventHold(event.venueId, event.eventId);
}
