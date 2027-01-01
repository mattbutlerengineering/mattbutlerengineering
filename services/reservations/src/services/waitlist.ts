import { prisma } from "./database.js";
import { calculatePosition, estimateWaitMinutes, recalculatePositions } from "./waitlist-utils.js";
import { Prisma } from "../generated/prisma/index.js";
import type { WaitlistStatus } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { sittingsOf, mayHaveLeft } from "./departed-parties.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { currentServiceDateV2 } from "@mbe/availability";
import { loadHours, serviceDayStart } from "./current-service-day.js";
import { isWaitlistPaused } from "./availability-notices.js";
import { pausedTableIds, runningTurnRules } from "./paused-tables.js";
import {
  estimateWaitlistQueue,
  OVERSTAY_LOOKBACK_MS,
  type EstimateCombination,
  type EstimateHold,
  type EstimateQueueParty,
  type EstimateReservation,
  type EstimateTable,
} from "./waitlist-estimate.js";
import {
  partyFitsTable,
  resolveGuestNoticeLocale,
  type VenueSettings,
  type WaitlistNotificationChannel,
} from "@mbe/types";

/** How long a notified party has to claim their table before the entry expires. */
const NOTIFY_CLAIM_WINDOW_MS = 5 * 60 * 1000;

/** Statuses a host can still seat or cancel; terminal entries are left untouched. */
const OPEN_STATUSES: WaitlistStatus[] = ["waiting", "notified"];

/** Tonight's list: a party nobody took off an earlier day's is no longer in line. */
async function tonight(venueId: string): Promise<{ venueId: string; createdAt: { gte: Date } }> {
  return { venueId, createdAt: { gte: await serviceDayStart(venueId, new Date()) } };
}

/** Transaction-scoped advisory lock serializing waitlist position mutations per venue. */
function waitlistVenueLockSql(venueId: string): Prisma.Sql {
  return Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`waitlist:${venueId}`})::bigint)`;
}

/** Prisma raises P2025 when the guarded `where` matches no row. */
function isRecordNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2025";
}

export interface WaitlistEntryData {
  id: string;
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string | null;
  position: number;
  estimatedWaitMinutes: number | null;
  status: WaitlistStatus;
  notifiedAt: Date | null;
  notifiedChannel?: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface CreateWaitlistEntryInput {
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  avgTurnTimeMinutes?: number;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

const LOOKAHEAD_MS = 24 * 60 * 60 * 1000;

interface EstimatorSnapshot {
  now: Date;
  tables: EstimateTable[];
  reservations: EstimateReservation[];
  holds: EstimateHold[];
  /** Tables staff paused: kept in `tables`, but no party is counted on to sit there. */
  blockedTableIds: ReadonlySet<string>;
  /** Tables the venue lets staff join for one party. */
  combinations: EstimateCombination[];
  settings: VenueSettings | null | undefined;
  durationRules: Awaited<ReturnType<typeof runningTurnRules>>;
}

/**
 * Loads the venue's settings, active tables, live PENDING/CONFIRMED bookings
 * (including combination member tables), active holds and paused tables once for the
 * multi-class DES queue estimator (`estimateWaitlistQueue`).
 */
async function loadEstimatorSnapshot(venueId: string, now: Date): Promise<EstimatorSnapshot> {
  const lookahead = new Date(now.getTime() + LOOKAHEAD_MS);
  const [venue, tables, rawReservations, rawHolds, blockedTableIds, durationRules, joins] =
    await Promise.all([
      prisma.venue.findUnique({ where: { id: venueId }, select: { settings: true } }),
      prisma.table.findMany({ where: bookableTableWhere(venueId) }),
      prisma.reservation.findMany({
        where: {
          venueId,
          status: { in: ["PENDING", "CONFIRMED"] },
          // Ended ones too: their party may still be at the table (#15192).
          endTime: { gt: new Date(now.getTime() - OVERSTAY_LOOKBACK_MS) },
          startTime: { lt: lookahead },
        },
        include: { combination: { select: { members: { select: { tableId: true } } } } },
      }),
      typeof prisma.reservationHold?.findMany === "function"
        ? prisma.reservationHold.findMany({
            where: {
              venueId,
              expiresAt: { gt: now },
              endTime: { gt: now },
              startTime: { lt: lookahead },
            },
            include: { combination: { select: { members: { select: { tableId: true } } } } },
          })
        : Promise.resolve([]),
      pausedTableIds(venueId, now),
      runningTurnRules(venueId, now),
      prisma.tableCombination.findMany({
        where: { venueId, isActive: true },
        select: { minSeats: true, maxSeats: true, members: { select: { tableId: true } } },
      }),
    ]);

  const reservations: EstimateReservation[] = rawReservations.map((r) => {
    const memberIds = (
      r as { combination?: { members: { tableId: string }[] } | null }
    ).combination?.members.map((m) => m.tableId);
    return {
      id: r.id,
      tableId: r.tableId,
      startTime: r.startTime,
      endTime: r.endTime,
      status: r.status,
      ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
    };
  });

  const holds: EstimateHold[] = rawHolds.map((h) => {
    const memberIds = (
      h as { combination?: { members: { tableId: string }[] } | null }
    ).combination?.members.map((m) => m.tableId);
    return {
      tableId: h.tableId,
      startTime: h.startTime,
      endTime: h.endTime,
      expiresAt: h.expiresAt,
      ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
    };
  });

  return {
    now,
    tables,
    reservations: await stillAtTables(venueId, now, tables, reservations),
    holds,
    blockedTableIds,
    combinations: joins.map(({ minSeats, maxSeats, members }) => ({
      minSeats,
      maxSeats,
      tableIds: members.map(({ tableId }) => tableId),
    })),
    durationRules,
    settings: venue?.settings as VenueSettings | null | undefined,
  };
}

/** A waiting party that moved up the queue, with everything needed to tell them. */
export interface ImprovedPosition {
  id: string;
  venueId: string;
  guestPhone: string;
  guestName: string | null;
  previousPosition: number;
  newPosition: number;
  /** Live estimate at the new position; null when no table can seat the party. */
  estimatedWaitMinutes: number | null;
}

/** Called after a queue shuffle with the parties that moved up (never with an empty list). */
export type OnPositionsImproved = (changes: ImprovedPosition[]) => void;

/**
 * The bookings, less the tables whose party sat down and has gone (#14359). One past its end holds
 * only the tables its party is surely still sitting at (#15192).
 */
async function stillAtTables(
  venueId: string,
  now: Date,
  tables: readonly { id: string; status: string }[],
  reservations: EstimateReservation[]
): Promise<EstimateReservation[]> {
  const started = reservations.filter((r) => mayHaveLeft(r, now));
  const sittings = await sittingsOf(prisma, venueId, now, started, tables);
  return reservations.flatMap((r) => {
    const { departure, seated = [] } = sittings.get(r) ?? {};
    const kept = r.endTime <= now ? seated : departure?.kept;
    if (!kept) return [r];
    return kept[0] ? [{ ...r, tableId: kept[0], occupiedTableIds: kept }] : [];
  });
}

/** A called party keeps its old position, so it can share one with a waiting party (#15150). */
export const LINE_ORDER = [
  { position: "asc" },
  { createdAt: "asc" },
] satisfies Prisma.WaitlistEntryOrderByWithRelationInput[];

/** Everyone the wait estimate counts: the parties waiting, and those called to a table. */
const queueQuery = (inLine: Awaited<ReturnType<typeof tonight>>) => ({
  where: { ...inLine, status: { in: ["waiting" as const, "notified" as const] } },
  orderBy: LINE_ORDER,
  select: { id: true, partySize: true, status: true },
});

/** Called parties take their table before anyone still waiting (#14360). */
function calledFirst<T extends { status: string }>(queue: readonly T[]): T[] {
  return [
    ...queue.filter((e) => e.status !== "waiting"),
    ...queue.filter((e) => e.status === "waiting"),
  ];
}

async function recalculateVenuePositions(
  venueId: string,
  onImproved?: OnPositionsImproved
): Promise<void> {
  let before: WaitingRow[] = [];
  let updated: Array<{ id: string; position: number }> = [];
  const inLine = await tonight(venueId);

  // A raw `$executeRaw` call bypasses `venue-scoped-prisma.ts`'s per-call
  // auto-wrap (`$`-prefixed methods pass through unwrapped, on purpose) —
  // open its own explicit transaction and set app.venue_id there (ADR-026
  // part 6), serialized per venue by advisory lock.
  await inVenueTransaction(prisma, venueId, async (tx) => {
    await tx.$executeRaw(waitlistVenueLockSql(venueId));
    const entryRepo = tx.waitlistEntry ?? prisma.waitlistEntry;
    const waitingEntries = await entryRepo.findMany({
      where: { ...inLine, status: "waiting" },
      // Join order, not the stored position: a party back from "notified" still carries its old
      // number, which the next party may have moved into.
      orderBy: [{ createdAt: "asc" }, { position: "asc" }],
      select: {
        id: true,
        venueId: true,
        partySize: true,
        guestName: true,
        guestPhone: true,
        locale: true,
        position: true,
      },
    });
    before = waitingEntries;
    updated = recalculatePositions(waitingEntries);
    if (updated.length === 0) return;

    const rows = Prisma.join(
      updated.map((entry) => Prisma.sql`(${entry.id}, ${entry.position}::int)`)
    );
    await tx.$executeRaw`
      UPDATE "waitlist_entries" AS w
      SET position = v.position,
          -- Estimate follows position: keep the entry's own turn time
          -- (estimate / position at join) and re-multiply by its new position.
          estimated_wait_minutes = (w.estimated_wait_minutes / GREATEST(w.position, 1)) * v.position
      FROM (VALUES ${rows}) AS v(id, position)
      WHERE w.id = v.id
    `;
  });

  if (onImproved && updated.length > 0) await reportImproved(venueId, before, updated, onImproved);
}

type WaitingRow = Pick<
  WaitlistEntryData,
  "id" | "venueId" | "partySize" | "guestName" | "guestPhone" | "locale" | "position"
>;

async function reportImproved(
  venueId: string,
  before: readonly WaitingRow[],
  after: readonly { id: string; position: number }[],
  onImproved: OnPositionsImproved
): Promise<void> {
  const newPositions = new Map(after.map((e) => [e.id, e.position]));
  const moved = before.filter((e) => (newPositions.get(e.id) ?? e.position) < e.position);
  if (moved.length === 0) return;

  // The position change is already saved; an estimator failure (e.g. a venue with
  // no duration rules) must not turn that successful mutation into a 500.
  let estimates: Map<string, number | null>;
  try {
    const [snap, called] = await Promise.all([
      loadEstimatorSnapshot(venueId, new Date()),
      prisma.waitlistEntry.findMany({
        where: { ...(await tonight(venueId)), status: "notified" },
        select: { id: true, partySize: true },
      }),
    ]);
    const ordered = [...before]
      .sort(
        (a, b) => (newPositions.get(a.id) ?? a.position) - (newPositions.get(b.id) ?? b.position)
      )
      .map((e) => ({ id: e.id, partySize: e.partySize }));
    estimates = estimateWaitlistQueue({ ...snap, queue: [...called, ...ordered] });
  } catch (err) {
    process.stderr.write(
      JSON.stringify({
        venueId,
        err: String(err),
        msg: "waitlist position-update estimate failed",
      }) + "\n"
    );
    return;
  }
  onImproved(
    moved.map((e) => {
      const newPosition = newPositions.get(e.id) ?? e.position;
      return {
        id: e.id,
        venueId: e.venueId,
        guestPhone: e.guestPhone,
        ...(e.locale ? { locale: e.locale } : {}),
        guestName: e.guestName,
        previousPosition: e.position,
        newPosition,
        estimatedWaitMinutes: estimates.get(e.id) ?? null,
      };
    })
  );
}

/** Whether nobody is at the table, or due at it before the party would be done; being cleared counts as free. */
function isFreeFor(
  snap: EstimatorSnapshot,
  table: EstimateTable | undefined,
  party: EstimateQueueParty
): boolean {
  if (!table) return false;
  const anyParty = { ...table, minCovers: 1, maxCovers: null, capacity: party.partySize };
  const status = table.status === "DIRTY" ? "AVAILABLE" : table.status;
  const tables = [{ ...anyParty, status }];
  const queue = [party];
  return estimateWaitlistQueue({ ...snap, tables, queue }).get(party.id) === 0;
}

/** The smallest table, or tables that join, the party could take now, leaving out `taken` ones. */
function tablesFor(
  snap: EstimatorSnapshot,
  party: EstimateQueueParty,
  taken: ReadonlySet<string>
): string[] | undefined {
  const byId = new Map(snap.tables.map((table) => [table.id, table]));
  return [
    ...snap.tables
      .filter((table) => partyFitsTable(table, party.partySize))
      .sort((a, b) => a.capacity - b.capacity)
      .map(({ id }) => [id]),
    ...snap.combinations
      .filter((c) => c.minSeats <= party.partySize && party.partySize <= c.maxSeats)
      .sort((a, b) => a.maxSeats - b.maxSeats)
      .map(({ tableIds }) => [...tableIds]),
  ].find(
    (ids) =>
      ids.length > 0 && ids.every((id) => !taken.has(id) && isFreeFor(snap, byId.get(id), party))
  );
}

/** The tables each called party is about to take, first called first. */
function holdForCalled(
  snap: EstimatorSnapshot,
  called: readonly EstimateQueueParty[]
): Set<string> {
  const held = new Set<string>();
  for (const party of called) for (const id of tablesFor(snap, party, held) ?? []) held.add(id);
  return held;
}

export const waitlistService = {
  async create(input: CreateWaitlistEntryInput): Promise<WaitlistEntryData> {
    const { venueId, partySize, guestName, guestPhone, avgTurnTimeMinutes } = input;
    const snap =
      avgTurnTimeMinutes === undefined ? await loadEstimatorSnapshot(venueId, new Date()) : null;
    const inLine = await tonight(venueId);

    return inVenueTransaction(prisma, venueId, async (tx) => {
      await tx.$executeRaw(waitlistVenueLockSql(venueId));
      const entryRepo = tx.waitlistEntry ?? prisma.waitlistEntry;
      let existingCount: number;
      let estimatedWait: number | null;

      if (avgTurnTimeMinutes !== undefined) {
        existingCount = await entryRepo.count({
          where: { ...inLine, status: "waiting" },
        });
        estimatedWait = estimateWaitMinutes(calculatePosition(existingCount), avgTurnTimeMinutes);
      } else {
        const inQueue = await entryRepo.findMany(queueQuery(inLine));
        existingCount = inQueue.filter((e) => e.status === "waiting").length;
        const newPartyKey = "__new_waitlist_entry__";
        const estimates = estimateWaitlistQueue({
          ...snap!,
          queue: [...calledFirst(inQueue), { id: newPartyKey, partySize }],
        });
        estimatedWait = estimates.get(newPartyKey) ?? null;
      }

      const position = calculatePosition(existingCount);
      const normalizedEmail = input.guestEmail?.trim().toLowerCase() || null;
      return entryRepo.create({
        data: {
          venueId,
          partySize,
          guestName,
          guestPhone,
          ...(normalizedEmail ? { guestEmail: normalizedEmail } : {}),
          ...(input.locale ? { locale: resolveGuestNoticeLocale(input.locale) } : {}),
          position,
          estimatedWaitMinutes: estimatedWait,
        },
      });
    });
  },

  /**
   * Replaces each waiting entry's stored (join-time) estimate with one computed
   * from current multi-class discrete-event queue simulation. Entries that no
   * table can seat get null ("estimate unavailable"), never a stale or zero value.
   * Computed on every read, never persisted. The whole waiting queue is simulated
   * even when the caller asks about one entry, so parties ahead are counted.
   */
  async withLiveEstimates<T extends WaitlistEntryData>(entries: T[]): Promise<T[]> {
    const first = entries[0];
    if (!first) return entries;
    if (!entries.some((e) => e.status === "waiting")) return entries;
    const inLine = await tonight(first.venueId);
    const [snap, queue] = await Promise.all([
      loadEstimatorSnapshot(first.venueId, new Date()),
      prisma.waitlistEntry.findMany(queueQuery(inLine)),
    ]);
    const estimates = estimateWaitlistQueue({ ...snap, queue: calledFirst(queue) });
    return entries.map((entry) => {
      if (entry.status !== "waiting") return entry;
      const minutes = estimates.get(entry.id) ?? null;
      return { ...entry, estimatedWaitMinutes: minutes };
    });
  },

  async listWaiting(venueId: string): Promise<WaitlistEntryData[]> {
    return prisma.waitlistEntry.findMany({
      where: { ...(await tonight(venueId)), status: "waiting" },
      orderBy: LINE_ORDER,
    });
  },

  /**
   * The waiting parties a free table, or free tables that join, fit right now, in line order: who
   * to call when a called party did not come (#14327). A table being cleared counts, because hosts
   * call while it is reset. One that a called party is about to take does not (#14368). A venue that
   * has set up no tables gets the whole list.
   */
  async listSeatableNow(venueId: string): Promise<WaitlistEntryData[]> {
    const inLine = await prisma.waitlistEntry.findMany({
      where: { ...(await tonight(venueId)), status: { in: ["waiting", "notified"] } },
      orderBy: LINE_ORDER,
    });
    const waiting = inLine.filter((entry) => entry.status === "waiting");
    if (waiting.length === 0) return waiting;
    const now = new Date();
    const snap = await loadEstimatorSnapshot(venueId, now);
    if (snap.tables.length === 0) return waiting;

    const held = holdForCalled(
      snap,
      inLine.filter((entry) => entry.status === "notified")
    );
    return waiting.filter((party) => tablesFor(snap, party, held) !== undefined);
  },

  /**
   * The tables kept for parties already called, by the rule `listSeatableNow` calls the next party
   * with, so Autopilot never gives one away (#15713). `called` is in line order.
   */
  async tablesHeldForCalled(
    venueId: string,
    called: readonly EstimateQueueParty[],
    now: Date
  ): Promise<string[]> {
    if (called.length === 0) return [];
    return [...holdForCalled(await loadEstimatorSnapshot(venueId, now), called)];
  },

  /** Whether staff paused tonight's walk-in list (#14447). */
  async isPaused(venueId: string): Promise<boolean> {
    const now = new Date();
    const hours = await loadHours(venueId, now);
    return hours !== null && isWaitlistPaused(hours, currentServiceDateV2(hours, now), now);
  },

  /** Whether an open entry was left on the list from an earlier service day (#14326). */
  async isLeftOver(entry: WaitlistEntryData): Promise<boolean> {
    if (!OPEN_STATUSES.includes(entry.status)) return false;
    return entry.createdAt < (await serviceDayStart(entry.venueId, new Date()));
  },

  /** Staff view: parties still waiting plus notified ones holding their claim window. */
  async listActive(venueId: string): Promise<WaitlistEntryData[]> {
    return prisma.waitlistEntry.findMany({
      where: { ...(await tonight(venueId)), status: { in: ["waiting", "notified"] } },
      orderBy: LINE_ORDER,
    });
  },

  async getById(id: string): Promise<WaitlistEntryData | null> {
    return prisma.waitlistEntry.findUnique({ where: { id } });
  },

  async seat(id: string, onImproved?: OnPositionsImproved): Promise<WaitlistEntryData | null> {
    let entry: WaitlistEntryData;
    try {
      entry = await prisma.waitlistEntry.update({
        where: { id, status: { in: OPEN_STATUSES } },
        data: { status: "seated" },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
    await recalculateVenuePositions(entry.venueId, onImproved);
    return entry;
  },

  /** Re-numbers the waiting queue after an entry left it by another door (a walk-in seating). */
  async recalculate(venueId: string, onImproved?: OnPositionsImproved): Promise<void> {
    await recalculateVenuePositions(venueId, onImproved);
  },

  async cancel(id: string, onImproved?: OnPositionsImproved): Promise<WaitlistEntryData | null> {
    let entry: WaitlistEntryData;
    try {
      entry = await prisma.waitlistEntry.update({
        where: { id, status: { in: OPEN_STATUSES } },
        data: { status: "cancelled" },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
    await recalculateVenuePositions(entry.venueId, onImproved);
    return entry;
  },

  /**
   * Records the notified lifecycle state on the row. Only a `waiting` entry
   * can be notified; anything else (seated/cancelled/already notified) -> null.
   */
  async markNotified(
    id: string,
    onImproved?: OnPositionsImproved
  ): Promise<WaitlistEntryData | null> {
    const notifiedAt = new Date();
    let entry: WaitlistEntryData;
    try {
      entry = await prisma.waitlistEntry.update({
        where: { id, status: "waiting" },
        data: {
          status: "notified",
          notifiedAt,
          expiresAt: new Date(notifiedAt.getTime() + NOTIFY_CLAIM_WINDOW_MS),
        },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
    // The notified party left the waiting queue: close the gap behind it.
    await recalculateVenuePositions(entry.venueId, onImproved);
    return entry;
  },

  /**
   * Records which channel delivered the table-ready notification (`"sms"` or `"email"`).
   */
  async setNotifiedChannel(
    id: string,
    channel: WaitlistNotificationChannel
  ): Promise<WaitlistEntryData | null> {
    try {
      return await prisma.waitlistEntry.update({
        where: { id, status: "notified" },
        data: { notifiedChannel: channel },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Undoes markNotified when the expiry job could not be scheduled, so the host
   * can retry. Only a `notified` entry reverts; anything else -> null.
   */
  async revertNotified(id: string): Promise<WaitlistEntryData | null> {
    let entry: WaitlistEntryData;
    try {
      entry = await prisma.waitlistEntry.update({
        where: { id, status: "notified" },
        data: { status: "waiting", notifiedAt: null, notifiedChannel: null, expiresAt: null },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
    await recalculateVenuePositions(entry.venueId);
    return entry;
  },

  /** Expires a notified entry; a no-op (null) if it was seated/cancelled meanwhile. */
  async expire(id: string): Promise<WaitlistEntryData | null> {
    try {
      return await prisma.waitlistEntry.update({
        where: { id, status: "notified" },
        data: { status: "expired" },
      });
    } catch (err) {
      if (isRecordNotFound(err)) return null;
      throw err;
    }
  },
};
