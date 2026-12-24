import { addDays } from "@mbe/availability";
import {
  CONFLICT_CHANGES_MAX,
  type AvailabilityChangeDetail,
  type AvailabilityChangeSummary,
} from "@mbe/types";
import type { Prisma, PrismaClient, ReservationStatus } from "../generated/prisma/index.js";
import { readDetail } from "./availability-change-detail.js";
import type { BookedReservation } from "./availability-config-checks.js";
import type { ConfigRowV2WriteDb } from "./availability-config-rows-v2.js";
import type { AvailabilityRefusal } from "./availability-refusal.js";
import { NOT_BOOKED_STATUSES } from "./slot-rules.js";

export type StoreDb = ConfigRowV2WriteDb &
  Pick<
    PrismaClient,
    | "venue"
    | "reservation"
    | "availabilityChange"
    | "table"
    | "floorPlanSection"
    | "closureOutcome"
    | "$executeRaw"
  >;

export type StoreClient = Pick<PrismaClient, "$transaction">;

/** What `commitSaveV2` returns: every refusal is thrown so the tx rolls back. */
export type SavedChange = { kind: "saved"; version: number; changeId: string };

export type SaveOutcome =
  | SavedChange
  | Extract<
      AvailabilityRefusal,
      { kind: "version_conflict" | "not_found" | "invalid" | "stranded" }
    >;

/** What a request's `prepare` adds to the audit row once the plan is known. */
export interface SavePrepared {
  /** Merged into the audit row's `inverse` (a Tonight change's replay key). */
  inverseMeta?: Record<string, unknown>;
  summary?: string;
  detail?: AvailabilityChangeDetail | null;
  /** Replaces the plan's affected dates (a one-date reopen links to its day). */
  range?: { from: string | null; to: string | null };
  /** Whether guests were told; the column's default when absent. */
  notifiedGuests?: boolean;
}

/**
 * `{ expected }` is a compare-and-set a stale draft is refused at; `{ current: true }` bumps
 * unconditionally, for a command that takes no `expectedVersion` (ending Tonight, #8121).
 */
export type SaveVersion = { expected: number } | { current: true };

/**
 * How long after its start a PENDING/CONFIRMED booking still counts as a late guest rather than
 * a seated party. A reservation has no seated state, so a party that started longer ago than
 * this is treated as seated and left out (Owner decision on #7685, "late guests only").
 */
const LATE_GUEST_GRACE_MINUTES = 30;

/**
 * Bookings a change can still affect at `now`: those starting later, and late guests: PENDING or
 * CONFIRMED bookings that started within the grace window and have not ended.
 */
export function stillToServeWhere(now: Date) {
  const graceStart = new Date(now.getTime() - LATE_GUEST_GRACE_MINUTES * 60_000);
  return {
    OR: [
      { startTime: { gte: now } },
      {
        status: { in: ["PENDING", "CONFIRMED"] as ReservationStatus[] },
        startTime: { gte: graceStart },
        endTime: { gt: now },
      },
    ],
  };
}

/** Future, still-booked reservations: the ones a change could strand. */
export async function futureBookings(
  db: Pick<PrismaClient, "reservation">,
  venueId: string,
  today: string,
  now: Date
): Promise<BookedReservation[]> {
  const rows = await db.reservation.findMany({
    where: {
      venueId,
      // From yesterday's service day: a service running past midnight is still
      // yesterday's (ADR-029), and `stillToServeWhere` keeps the scan to bookings not yet over.
      date: { gte: new Date(`${addDays(today, -1)}T00:00:00.000Z`) },
      ...stillToServeWhere(now),
      status: { notIn: [...NOT_BOOKED_STATUSES] },
    },
    select: {
      id: true,
      tableId: true,
      startTime: true,
      partySize: true,
      date: true,
      guestName: true,
      combination: { select: { members: { select: { tableId: true } } } },
    },
  });
  return rows.map(({ combination, ...row }) => ({
    ...row,
    ...(combination?.members.length
      ? { occupiedTableIds: combination.members.map((m) => m.tableId) }
      : {}),
  }));
}

const CHANGE_SUMMARY_SELECT = {
  id: true,
  actorId: true,
  at: true,
  kind: true,
  summary: true,
  summaryDetail: true,
} as const;

/** The audit row as the wire names it; `detail` only when the row has a readable one. */
export const toSummary = (row: {
  id: string;
  actorId: string;
  at: Date;
  kind: string;
  summary: string;
  summaryDetail?: unknown;
}): AvailabilityChangeSummary => {
  const detail = readDetail(row.summaryDetail);
  return {
    id: row.id,
    actorId: row.actorId,
    at: row.at.toISOString(),
    kind: row.kind,
    summary: row.summary,
    ...(detail ? { detail } : {}),
  };
};

type ChangeLookupDb = Pick<PrismaClient, "venue" | "availabilityChange">;

/** The latest change by the version it produced; rows without one (older) come after, by `at`. */
function newestChange(db: Pick<PrismaClient, "availabilityChange">, venueId: string) {
  return db.availabilityChange.findFirst({
    where: { venueId },
    orderBy: [{ version: { sort: "desc", nulls: "last" } }, { at: "desc" }],
    select: CHANGE_SUMMARY_SELECT,
  });
}

/**
 * Refuses a save whose draft is on `expectedVersion`. The changes are ordered by the version they
 * produced, never by `at`: `at` is stamped before the venue row lock is taken, so a change that waited
 * on the lock can commit a higher version with an older `at`.
 */
export async function refuseStale(
  db: ChangeLookupDb,
  venueId: string,
  expectedVersion: number
): Promise<Extract<AvailabilityRefusal, { kind: "version_conflict" | "not_found" }>> {
  const exists = await db.venue.findUnique({
    where: { id: venueId },
    select: { id: true, availabilityVersion: true },
  });
  if (!exists) return { kind: "not_found" };
  const currentVersion = exists.availabilityVersion;
  const since = await db.availabilityChange.findMany({
    where: { venueId, version: { gt: expectedVersion } },
    orderBy: { version: "desc" },
    take: CONFLICT_CHANGES_MAX,
    select: CHANGE_SUMMARY_SELECT,
  });
  const winner = since[0] ?? (await newestChange(db, venueId));
  const total = currentVersion - expectedVersion;
  return {
    kind: "version_conflict",
    currentVersion,
    winningChange: winner && toSummary(winner),
    ...(total >= 1 ? { changesSince: { total, changes: since.map(toSummary) } } : {}),
  };
}

/**
 * Refuses a save that already won its compare-and-set on `committedVersion` but must still be
 * answered as stale (a series a teammate changed since the draft read it).
 */
export async function refuseSeriesChanged(
  db: Pick<PrismaClient, "availabilityChange">,
  venueId: string,
  committedVersion: number
): Promise<Extract<AvailabilityRefusal, { kind: "version_conflict" }>> {
  const winner = await newestChange(db, venueId);
  return {
    kind: "version_conflict",
    currentVersion: committedVersion,
    winningChange: winner && toSummary(winner),
  };
}

export const toDbDate = (d: string | null): Date | null =>
  d ? new Date(`${d}T00:00:00.000Z`) : null;

/** The audit row's `summary_detail` column: written when there is a detail, left NULL otherwise. */
export const detailData = (detail: AvailabilityChangeDetail | null) =>
  detail ? { summaryDetail: detail as unknown as Prisma.InputJsonValue } : {};
