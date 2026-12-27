import { randomUUID } from "node:crypto";
import { serviceDayInstant } from "@mbe/availability";
import type { Prisma } from "../generated/prisma/index.js";
import type { PaymentsPort } from "../transitions/ports.js";
import type { DepositService } from "./deposit.js";
import { StripeOperationError } from "./stripe.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { resolveProposalVenueId, hashProposalToken, TOKEN_PATTERN } from "./public-proposal.js";
import { recordReservationEvent, toEventState, SYSTEM_ACTOR } from "./reservation-events.js";
import {
  NOT_BOOKED_STATUSES,
  activeHoldWindow,
  overlapWindow,
  serviceDayConflictWindow,
} from "./slot-rules.js";
import { tableAdvisoryLockSql } from "./book-slot.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { stageBigTableEmail, stageEventAccepted, type AfterCommit } from "./big-table-jobs.js";

/** An unpaid acceptance holds its tables this long before another guest may take them. */
export const EVENT_HOLD_MINUTES = 15;
const HOLD_MS = EVENT_HOLD_MINUTES * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** Default evening service window (venue-local) for legacy rows without explicit event times. */
const DEFAULT_EVENT_START_MINUTES = 17 * 60;
const DEFAULT_EVENT_END_MINUTES = 23 * 60;
const DEFAULT_SINGLE_TIME_DURATION_MINUTES = 180;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface EventWindowOptions {
  startTime?: string | null;
  endTime?: string | null;
  ianaTimezone?: string | null;
}

function parseHHMM(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = HHMM_RE.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function resolveServiceInstant(serviceDate: string, minute: number, tz: string): Date {
  return (
    serviceDayInstant(serviceDate, minute, tz) ??
    serviceDayInstant(serviceDate, minute + 60, tz) ??
    new Date(new Date(`${serviceDate}T00:00:00.000Z`).getTime() + minute * MINUTE_MS)
  );
}

/**
 * The Big Table (#11814, #12878): builds the real venue-timezone time window that an accepted
 * private event holds its tables for, so lunch and next-day turns remain bookable.
 *
 * - When `startTime` and `endTime` (`HH:MM`) are provided, converts them in `ianaTimezone`
 *   (defaulting to `"UTC"` if omitted).
 * - When only `startTime` is provided, reserves a 3-hour window starting at `startTime`.
 * - When neither time is set (legacy rows) and `ianaTimezone` is known, falls back to the
 *   evening service window (`17:00`–`23:00` local) instead of blocking 36 hours.
 * - When called with neither times nor timezone (1-arg legacy fallback), keeps the 36-hour
 *   conservative span from UTC midnight so cross-timezone callers never under-block.
 */
/**
 * Resolves a `(startTime, endTime)` pair atomically: if the proposal specifies its own `startTime`,
 * both fields come from the proposal (never mixing `proposal.startTime` with `request.endTime`).
 */
function resolveEventTimePair(
  proposal: { startTime: string | null; endTime: string | null },
  request: { startTime: string | null; endTime: string | null }
): { startTime: string | null; endTime: string | null } {
  return proposal.startTime != null
    ? { startTime: proposal.startTime, endTime: proposal.endTime }
    : { startTime: request.startTime, endTime: request.endTime };
}

export function eventWindow(
  date: Date,
  options?: EventWindowOptions
): { startTime: Date; endTime: Date } {
  const serviceDate = date.toISOString().slice(0, 10);
  const startMin = parseHHMM(options?.startTime);
  const endMin = parseHHMM(options?.endTime);

  if (startMin !== null) {
    const tz = options?.ianaTimezone ?? "UTC";
    const resolvedEndMin =
      endMin !== null && endMin > startMin
        ? endMin
        : startMin + DEFAULT_SINGLE_TIME_DURATION_MINUTES;
    const startInstant = resolveServiceInstant(serviceDate, startMin, tz);
    let endInstant = resolveServiceInstant(serviceDate, resolvedEndMin, tz);
    // DST spring-forward can shift a nonexistent start time past an existing end time; clamp duration.
    if (endInstant.getTime() <= startInstant.getTime()) {
      endInstant = new Date(startInstant.getTime() + (resolvedEndMin - startMin) * MINUTE_MS);
    }
    return { startTime: startInstant, endTime: endInstant };
  }

  if (options?.ianaTimezone) {
    return {
      startTime: resolveServiceInstant(
        serviceDate,
        DEFAULT_EVENT_START_MINUTES,
        options.ianaTimezone
      ),
      endTime: resolveServiceInstant(serviceDate, DEFAULT_EVENT_END_MINUTES, options.ianaTimezone),
    };
  }

  return { startTime: date, endTime: new Date(date.getTime() + 36 * HOUR_MS) };
}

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
  { kind: "missing" } | { kind: "expired" } | { kind: "conflict" } | { kind: "declined" };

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

/** Guests spread over the arrangement, filling each table to capacity in turn (never below 1). */
function splitParty(partySize: number, capacities: number[]): number[] {
  let left = partySize;
  return capacities.map((capacity) => {
    const take = Math.max(1, Math.min(capacity, left));
    left = Math.max(0, left - take);
    return take;
  });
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
  reason: string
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
  for (const row of rows) {
    await tx.reservation.update({
      where: { id: row.id },
      data: { status: "CANCELLED", cancellationReason: reason },
    });
    await recordReservationEvent(tx, {
      reservationId: row.id,
      venueId,
      kind: "cancelled",
      actor: SYSTEM_ACTOR,
      from: toEventState(row),
      to: toEventState({ ...row, status: "CANCELLED" }),
    });
  }
  const eventIds = [...new Set(rows.map((r) => r.eventId).filter((id): id is string => !!id))];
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
      status: { notIn: [...NOT_BOOKED_STATUSES] },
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

  return inVenueTransaction(prisma, venueId, async (tx): Promise<HoldOutcome> => {
    const found = await tx.eventProposal.findFirst({ where: { tokenHash, venueId } });
    if (!found) return { kind: "missing" };
    await tx.$queryRaw`SELECT id FROM event_proposals WHERE id = ${found.id} FOR UPDATE`;
    const proposal = await tx.eventProposal.findUniqueOrThrow({
      where: { id: found.id },
      include: { request: true, venue: { select: { currencyCode: true, ianaTimezone: true } } },
    });

    if (proposal.status === "ACCEPTED") return { kind: "accepted" };
    const lapsed = proposal.expiresAt !== null && proposal.expiresAt <= now;
    if (proposal.status !== "SENT" || lapsed) return { kind: "expired" };

    const tableIds = tableIdsOf(proposal.arrangement);
    if (tableIds.length === 0) return { kind: "conflict" };
    const currency = proposal.venue.currencyCode.toLowerCase();
    const cutoff = new Date(now.getTime() - HOLD_MS);

    if (proposal.eventId) {
      const live = await tx.reservation.findMany({
        where: { venueId, eventId: proposal.eventId, status: "PENDING", createdAt: { gt: cutoff } },
        orderBy: { id: "asc" },
      });
      const anchor = live[0];
      if (anchor && live.length === tableIds.length) {
        return holdResult(
          venueId,
          proposal.eventId,
          anchor.id,
          proposal.depositCents,
          currency,
          false
        );
      }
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
      select: { id: true, capacity: true },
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
    const sizes = splitParty(
      proposal.request.partySize,
      ordered.map((t) => t.capacity)
    );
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
          guestName: proposal.request.guestName,
          guestEmail: proposal.request.guestEmail,
          guestPhone: proposal.request.guestPhone,
          notes: `Big Table event (${tableIds.length} tables)`,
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
    return holdResult(venueId, eventId, anchor[0]!.id, proposal.depositCents, currency, true);
  });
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
export async function releaseEventHold(venueId: string, eventId: string): Promise<void> {
  await inVenueTransaction(prisma, venueId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM event_proposals WHERE event_id = ${eventId} FOR UPDATE`;
    await cancelPendingEvents(tx, venueId, { eventId }, "event_deposit_failed");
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
      await tx.eventProposal.update({
        where: { id: proposal.id },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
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
 * live pending holds, marks both the proposal and its request DECLINED, and records the optional
 * guest note for the venue operator.
 */
export async function declineProposal(
  token: string,
  note?: string,
  now: Date = new Date()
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
    const proposal = await tx.eventProposal.findUniqueOrThrow({ where: { id: found.id } });

    if (proposal.status === "DECLINED") return { kind: "declined" };
    if (proposal.status === "ACCEPTED") return { kind: "conflict" };
    const lapsed = proposal.expiresAt !== null && proposal.expiresAt <= now;
    if (proposal.status !== "SENT" || lapsed) return { kind: "expired" };

    if (proposal.eventId) {
      await cancelPendingEvents(tx, venueId, { eventId: proposal.eventId }, "event_declined");
    }

    const trimmedNote = note?.trim();
    await tx.eventProposal.update({
      where: { id: proposal.id },
      data: {
        status: "DECLINED",
        eventId: null,
        declineNote: trimmedNote ? trimmedNote : null,
      },
    });
    await tx.eventRequest.update({
      where: { id: proposal.requestId },
      data: { status: "DECLINED" },
    });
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
