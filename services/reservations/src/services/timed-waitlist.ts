import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import type { WaitlistStatus } from "../generated/prisma/index.js";

/**
 * Time-based waitlist (#10480, ADR-042). An entry is tied to a service date and a
 * venue-local time. It is joined only when the server's own availability pipeline
 * refuses that time with `no_table` or `pacing` and the waitlist channel is open. A
 * freed time runs the pipeline again before any offer is made.
 *
 * Callers must be inside the venue's context. Background callers (a cancellation
 * hook, a sweep) wrap the call in `runWithVenueContext(venueId, ...)`.
 */

/** Assumption: a future-date offer needs longer than the walk-in 5 minutes (issue recommends 30). */
export const TIMED_CLAIM_WINDOW_MS = 30 * 60 * 1000;

const WAITLISTABLE_CODES: readonly string[] = ["no_table", "pacing"];
const OPEN_STATUSES: WaitlistStatus[] = ["waiting", "notified"];

export interface TimedSlot {
  /** Civil service date, `YYYY-MM-DD`. */
  serviceDate: string;
  /** Venue-local `HH:mm` on the service date. */
  time: string;
}

/** What the pipeline said about one slot, plus whether the waitlist channel is open that day. */
export interface SlotVerdict {
  outcome: "available" | "unavailable" | "needs_override";
  code?: string;
  waitlistOpen: boolean;
}

export interface TimedWaitlistEntryData extends TimedSlot {
  id: string;
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  status: WaitlistStatus;
}

/** Everything the service cannot decide itself; injected so the rules are testable without a database. */
export interface TimedWaitlistDeps {
  /** One guest-channel pipeline run for the slot (never staff override). */
  walk(venueId: string, query: TimedSlot & { partySize: number }, now: Date): Promise<SlotVerdict>;
  /** False when no bookable table could ever seat the party. */
  canEverSeat(venueId: string, partySize: number): Promise<boolean>;
  /** Tell the guest their time is free. Called only after the entry is claimed. */
  notify(entry: TimedWaitlistEntryData, expiresAt: Date): Promise<void>;
}

export interface JoinTimedWaitlistInput extends TimedSlot {
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
}

export type JoinResult =
  | { kind: "joined"; entry: { id: string } & Record<string, unknown> }
  | { kind: "refused"; reason: "channel_closed" | "time_available" | "never_fits" }
  | { kind: "refused"; reason: "not_waitlistable"; code: string | undefined };

function dateOf(serviceDate: string): Date {
  return new Date(`${serviceDate}T00:00:00.000Z`);
}

function slotOf(row: { serviceDate: Date; requestedTime: string }): TimedSlot {
  return { serviceDate: row.serviceDate.toISOString().slice(0, 10), time: row.requestedTime };
}

/** Join only if the server's own pipeline run refuses the time with `no_table` or `pacing`. */
export async function joinTimedWaitlist(
  input: JoinTimedWaitlistInput,
  deps: TimedWaitlistDeps,
  now: Date
): Promise<JoinResult> {
  const { venueId, serviceDate, time, partySize, guestName, guestPhone } = input;
  const verdict = await deps.walk(venueId, { serviceDate, time, partySize }, now);
  if (verdict.outcome === "available") return { kind: "refused", reason: "time_available" };
  if (!verdict.code || !WAITLISTABLE_CODES.includes(verdict.code)) {
    return { kind: "refused", reason: "not_waitlistable", code: verdict.code };
  }
  if (!verdict.waitlistOpen) return { kind: "refused", reason: "channel_closed" };
  if (!(await deps.canEverSeat(venueId, partySize))) {
    return { kind: "refused", reason: "never_fits" };
  }
  const entry = await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.create({
      data: {
        venueId,
        serviceDate: dateOf(serviceDate),
        requestedTime: time,
        partySize,
        guestName,
        guestPhone,
      },
    })
  );
  return { kind: "joined", entry };
}

export type OfferResult = { kind: "none" } | { kind: "offered"; entryId: string };

/**
 * A time was freed (a booking or hold cancelled or released). Walk the waiting entries
 * for that exact time in join order; the first whose own pipeline run says `available` is
 * claimed and told. Only one party is offered per call. The pipeline runs before the claim
 * and before any message, so a block added in the meantime means no offer.
 */
export async function offerFreedTime(
  venueId: string,
  slot: TimedSlot,
  deps: TimedWaitlistDeps,
  now: Date
): Promise<OfferResult> {
  const where = { venueId, serviceDate: dateOf(slot.serviceDate), requestedTime: slot.time };
  const open = await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.findFirst({
      where: { ...where, status: "notified", expiresAt: { gt: now } },
      select: { id: true },
    })
  );
  if (open) return { kind: "none" };

  const waiting = await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.findMany({
      where: { ...where, status: "waiting" },
      orderBy: { createdAt: "asc" },
    })
  );

  for (const row of waiting) {
    const verdict = await deps.walk(venueId, { ...slot, partySize: row.partySize }, now);
    if (verdict.outcome !== "available") continue;
    const expiresAt = new Date(now.getTime() + TIMED_CLAIM_WINDOW_MS);
    const claimed = await inVenueTransaction(prisma, venueId, (tx) =>
      tx.timedWaitlistEntry.updateMany({
        where: { id: row.id, venueId, status: "waiting" },
        data: { status: "notified", notifiedAt: now, expiresAt },
      })
    );
    if (claimed.count === 0) continue;
    await deps.notify({ ...row, ...slot, status: "notified" }, expiresAt);
    return { kind: "offered", entryId: row.id };
  }
  return { kind: "none" };
}

/** Expire offers whose claim window lapsed, then pass each freed time to the next entry. */
export async function expireOffers(
  venueId: string,
  deps: TimedWaitlistDeps,
  now: Date
): Promise<{ expired: number; offered: string[] }> {
  const lapsed = await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.findMany({
      where: { venueId, status: "notified", expiresAt: { lte: now } },
    })
  );
  if (lapsed.length === 0) return { expired: 0, offered: [] };

  await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.updateMany({
      where: {
        id: { in: lapsed.map((row) => row.id) },
        venueId,
        status: "notified",
        expiresAt: { lte: now },
      },
      data: { status: "expired" },
    })
  );

  const slots = new Map(
    lapsed.map((row) => [`${slotOf(row).serviceDate} ${row.requestedTime}`, slotOf(row)])
  );
  const offered: string[] = [];
  for (const slot of slots.values()) {
    const result = await offerFreedTime(venueId, slot, deps, now);
    if (result.kind === "offered") offered.push(result.entryId);
  }
  return { expired: lapsed.length, offered };
}

/** End open entries whose service date is before `today` (venue-local `YYYY-MM-DD`). */
export async function endPastDates(venueId: string, today: string): Promise<number> {
  const result = await inVenueTransaction(prisma, venueId, (tx) =>
    tx.timedWaitlistEntry.updateMany({
      where: { venueId, status: { in: OPEN_STATUSES }, serviceDate: { lt: dateOf(today) } },
      data: { status: "expired" },
    })
  );
  return result.count;
}
