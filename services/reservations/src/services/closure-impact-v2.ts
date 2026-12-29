import {
  MINUTES_PER_DAY,
  SCOPE_HORIZON_DAYS,
  addDays,
  conflictBufferAtV2,
  expandSectionBlocks,
  localDateTimeOf,
  resolveDayV2,
  serviceDayInstant,
  validateConfigV2,
  type AvailabilitySnapshotV2,
  type ConfigIssueV2,
  type ResolvedClosure,
  type ResolvedDayV2,
} from "@mbe/availability";
import {
  BOOKING_ORIGIN_HOSTS,
  resolveGuestNoticeLocale,
  type AvailabilityBlock,
  type AvailabilityConfigV2,
  type ClosureAlongsideV2,
  type ClosureImpact,
  type ClosureImpactGroup,
  type ClosureImpactKind,
  type ClosureImpactReservation,
  type ClosureTargetV2,
  type DateException,
} from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import { strandReasonV2 } from "./availability-config-checks.js";
import {
  normalizeConfigV2WithBlocks,
  referenceIssuesV2,
  type ReferenceIssue,
} from "./availability-config-plan-v2.js";
import { stillToServeWhere } from "./availability-config-shared.js";
import { loadConfigStateV2, type ConfigStateV2, type StoreDbV2 } from "./availability-config-v2.js";
import { civilDateIn } from "./availability-migration.js";
import { owesRefund, refundOwedCents } from "./closure-deposit.js";
import { depositsStayingWithEvent } from "./closure-event-deposits.js";
import { givenBackGuestsV2 } from "./closure-given-back.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { loadSectionIndex } from "./section-index.js";
import {
  activeHoldWindow,
  checkTableConflict,
  NOT_BOOKED_STATUSES,
  tableTakenUntil,
  type HoldSlim,
  type ReservationSlim,
} from "./slot-rules.js";

/** A future booking shaped for closure impact analysis. */
export interface ImpactBooking {
  id: string;
  tableId: string | null;
  occupiedTableIds?: readonly string[];
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
  guestName: string | null;
  originHost?: string | null;
  locale?: string | null;
  /** Money taken or authorized. A card that was only saved is not a deposit to refund. */
  heldDeposit: { amountCents: number; currency: string } | null;
}

function occupiedTableIdsOf(row: {
  tableId: string | null;
  combination?: { members: { tableId: string }[] } | null;
}): string[] {
  const ids = new Set<string>();
  if (row.tableId) ids.add(row.tableId);
  for (const member of row.combination?.members ?? []) {
    ids.add(member.tableId);
  }
  return [...ids].sort();
}

/** Existing table occupancy (bookings and active holds) for proposed move collision checks. */
export interface Occupancy {
  reservations: readonly ReservationSlim[];
  holds: readonly HoldSlim[];
}

/**
 * V2 closure impact preview (ADR-041 Stage 4, #12838).
 * Evaluates a draft `DateException` or `AvailabilityBlock` against V2 config,
 * enforcing `validateConfigV2` (`exception_conflict` / `block_conflict`).
 */

type StoreClient = Pick<PrismaClient, "$transaction">;
type ImpactDbV2 = Pick<
  PrismaClient,
  "table" | "reservation" | "reservationHold" | "floorPlanSection"
>;

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;
const WHOLE_DAY_END = 2 * MINUTES_PER_DAY;
const toDbDate = (d: string): Date => new Date(`${d}T00:00:00.000Z`);

export function targetIdOf(target: ClosureTargetV2): string {
  return target.kind === "exception" ? target.exception.id : target.block.id;
}

export function targetDatesOf(target: ClosureTargetV2): {
  startsOn: string;
  endsOn: string | null;
} {
  const row = target.kind === "exception" ? target.exception : target.block;
  return { startsOn: row.startsOn, endsOn: row.endsOn ?? null };
}

function rebuildJoinRows(blocks: readonly AvailabilityBlock[]) {
  return blocks.flatMap((b) =>
    b.targetKind === "table" && !b.deletedAt
      ? b.tableIds.map((tableId) => ({ blockId: b.id, tableId }))
      : []
  );
}

function withAlongsideV2(
  config: AvailabilityConfigV2,
  alongside: ClosureAlongsideV2 | undefined
): AvailabilityConfigV2 {
  if (!alongside) return config;
  const remExc = new Set(alongside.removeExceptions);
  const upExc = new Set(alongside.upsertExceptions.map((e) => e.id));
  const remBlk = new Set(alongside.removeBlocks);
  const upBlk = new Set(alongside.upsertBlocks.map((b) => b.id));
  const dateExceptions: DateException[] = [
    ...config.dateExceptions.filter((e) => !remExc.has(e.id) && !upExc.has(e.id)),
    ...alongside.upsertExceptions,
  ];
  const availabilityBlocks: AvailabilityBlock[] = [
    ...config.availabilityBlocks.filter((b) => !remBlk.has(b.id) && !upBlk.has(b.id)),
    ...alongside.upsertBlocks,
  ];
  return {
    ...config,
    dateExceptions,
    availabilityBlocks,
    availabilityBlockTables: rebuildJoinRows(availabilityBlocks),
  };
}

export function withClosureV2(
  config: AvailabilityConfigV2,
  target: ClosureTargetV2,
  alongside?: ClosureAlongsideV2
): AvailabilityConfigV2 {
  const base = withAlongsideV2(config, alongside);
  if (target.kind === "exception") {
    return {
      ...base,
      dateExceptions: [
        ...base.dateExceptions.filter((e) => e.id !== target.exception.id),
        target.exception,
      ],
    };
  }
  const availabilityBlocks = [
    ...base.availabilityBlocks.filter((b) => b.id !== target.block.id),
    target.block,
  ];
  return {
    ...base,
    availabilityBlocks,
    availabilityBlockTables: rebuildJoinRows(availabilityBlocks),
  };
}

function kindOfTargetV2(target: ClosureTargetV2): ClosureImpactKind {
  if (target.kind === "exception") {
    return target.exception.kind === "closed" ? "closed" : "shortened";
  }
  return target.block.window == null ? "closed" : "shortened";
}

function wallMinutes(instant: Date, serviceDate: string, tz: string): number {
  const local = localDateTimeOf(instant, tz);
  const days = (Date.parse(local.date) - Date.parse(serviceDate)) / MS_PER_DAY;
  return days * MINUTES_PER_DAY + local.minute;
}

type StartRange = readonly [lo: number, hi: number];

function clearOfBand(
  ranges: readonly StartRange[],
  band: { from: number; to: number },
  span: number
): StartRange[] {
  const lastBefore = band.from - span;
  return ranges.flatMap(([lo, hi]) => [
    ...(lo <= lastBefore ? [[lo, Math.min(hi, lastBefore)] as const] : []),
    ...(hi >= band.to ? [[Math.max(lo, band.to), hi] as const] : []),
  ]);
}

/** Tonight's stops to new seatings: parties already booked still come, unlike a closure. */
function stopWindowIdsOf(snapshot: AvailabilitySnapshotV2): ReadonlySet<string> {
  return new Set(
    snapshot.config.availabilityBlocks
      .filter(
        (b) =>
          b.source === "tonight" &&
          (b.targetKind === "venue" || b.targetKind === "service") &&
          b.window != null &&
          b.window.to < WHOLE_DAY_END
      )
      .map((b) => b.id)
  );
}

/**
 * Whether the services a booking is in are closed from its start until they end, or gone with no
 * other service at its time. A booking in no service counts as closed once every service of the
 * day is.
 */
function closedForTheNight(
  snapshot: AvailabilitySnapshotV2,
  day: ResolvedDayV2,
  startMin: number,
  servedIds: ReadonlySet<string>
): boolean {
  const stops = stopWindowIdsOf(snapshot);
  const own = day.services.filter((s) => servedIds.has(s.venueServiceId));
  const atTheirTime = () =>
    day.services.filter((s) => s.opensAt <= startMin && startMin < s.closesAt);
  const theirs = servedIds.size === 0 ? day.services : own.length > 0 ? own : atTheirTime();
  return theirs.every((s) =>
    day.closures.some(
      (c) =>
        !stops.has(c.ruleId) &&
        (c.targetKind === "venue" ||
          (c.targetKind === "service" && c.venueServiceId === s.venueServiceId)) &&
        c.from <= startMin &&
        c.to >= s.closesAt
    )
  );
}

/** V2 counterpart of `moveTarget` in `closure-command-plan.ts`. */
export function moveTargetV2(
  after: AvailabilitySnapshotV2,
  serviceDate: string,
  booking: Pick<ClosureImpactReservation, "startTime" | "endTime">,
  tableIds: readonly string[],
  now: Date
): { startTime: Date; endTime: Date } | null {
  const start = new Date(booking.startTime);
  const durationMin = (Date.parse(booking.endTime) - start.getTime()) / MS_PER_MINUTE;
  const startMin = wallMinutes(start, serviceDate, after.timezone);
  const nowMin = wallMinutes(now, serviceDate, after.timezone);
  const day = resolveDayV2(after, serviceDate);
  // Tonight stop_window (not close_early to 2880) only stops new seatings, not runs-into.
  const stopWindowIds = stopWindowIdsOf(after);
  const spanOf = (band: { ruleId: string }): number =>
    stopWindowIds.has(band.ruleId) ? 1 : durationMin;

  const candidates = day.services.flatMap((s) => {
    const bands = day.closures.filter(
      (c) =>
        c.targetKind === "venue" ||
        (c.targetKind === "service" && c.venueServiceId === s.venueServiceId) ||
        (c.targetKind === "tables" && tableIds.some((id) => c.tableIds?.includes(id)))
    );
    const open: StartRange[] = [
      [Math.max(s.opensAt, nowMin), Math.min(s.lastSeatingAt, s.closesAt - durationMin)],
    ];
    const free = bands
      .reduce((ranges, band) => clearOfBand(ranges, band, spanOf(band)), open)
      .filter(([lo, hi]) => lo <= hi);
    return free.map(([lo, hi]) => Math.min(Math.max(startMin, lo), hi));
  });
  if (candidates.length === 0) return null;
  const best = candidates.reduce((a, b) => {
    const da = Math.abs(a - startMin);
    const db = Math.abs(b - startMin);
    return db < da || (db === da && b < a) ? b : a;
  });
  if (best === startMin) return null;
  const movedStart = serviceDayInstant(serviceDate, best, after.timezone);
  if (!movedStart) return null;
  return {
    startTime: movedStart,
    endTime: new Date(movedStart.getTime() + durationMin * MS_PER_MINUTE),
  };
}

function runsIntoBand(
  band: ResolvedClosure,
  startMin: number,
  endMin: number,
  servedServiceIds: ReadonlySet<string>
): boolean {
  const applies =
    band.targetKind === "venue" ||
    (band.targetKind === "service" &&
      band.venueServiceId !== undefined &&
      servedServiceIds.has(band.venueServiceId));
  return applies && band.from > startMin && band.from < endMin;
}

function assessV2(
  before: AvailabilitySnapshotV2,
  after: AvailabilitySnapshotV2,
  targetId: string,
  booking: ImpactBooking,
  replaced: ReadonlySet<string>
): { runsInto: boolean } | null {
  const strandedBefore = strandReasonV2(before, booking) !== null;
  if (!strandedBefore && strandReasonV2(after, booking) !== null) return { runsInto: false };

  const date = booking.date.toISOString().slice(0, 10);
  const startMin = wallMinutes(booking.startTime, date, after.timezone);
  const endMin = wallMinutes(booking.endTime, date, after.timezone);
  const dayAfter = resolveDayV2(after, date);
  const dayBefore = resolveDayV2(before, date);
  const servedBefore = dayBefore.services.filter(
    (s) => s.opensAt <= startMin && startMin < s.closesAt
  );
  const servedIds = new Set(servedBefore.map((s) => s.venueServiceId));
  if (strandedBefore) {
    // A blocked table or a stop to new bookings left the party coming; a closure does not (#14350).
    if (closedForTheNight(before, dayBefore, startMin, servedIds)) return null;
    if (closedForTheNight(after, dayAfter, startMin, servedIds)) return { runsInto: false };
    // Nor does opening after they arrive (#14363).
    const openAtStart = dayAfter.services.some(
      (s) => s.opensAt <= startMin && startMin < s.closesAt
    );
    if (servedBefore.length > 0 && !openAtStart) return { runsInto: false };
  }
  const draftBands = dayAfter.closures.filter(
    (band) => band.ruleId === targetId && runsIntoBand(band, startMin, endMin, servedIds)
  );
  const bandRunsInto = draftBands.some(
    (draft) =>
      !dayBefore.closures.some(
        (band) =>
          replaced.has(band.ruleId) &&
          band.from <= draft.from &&
          runsIntoBand(band, startMin, endMin, servedIds)
      )
  );
  const hours = servedBefore.map((was) => ({
    was,
    now: dayAfter.services.find((s) => s.venueServiceId === was.venueServiceId),
  }));
  const endsAfterClose = hours.some(
    ({ was, now }) =>
      now !== undefined &&
      now.closesAt < endMin &&
      (was.closesAt >= endMin || now.closesAt < was.closesAt)
  );
  const pastLastSeating = hours.some(
    ({ was, now }) =>
      now !== undefined && now.lastSeatingAt < startMin && was.lastSeatingAt >= startMin
  );
  if (bandRunsInto || endsAfterClose) return { runsInto: true };
  return pastLastSeating ? { runsInto: false } : null;
}

function toImpactReservation(booking: ImpactBooking, runsInto: boolean): ClosureImpactReservation {
  return {
    id: booking.id,
    startTime: booking.startTime.toISOString(),
    endTime: booking.endTime.toISOString(),
    partySize: booking.partySize,
    guestName: booking.guestName,
    deposit: booking.heldDeposit,
    runsIntoClosure: runsInto,
    originHost: BOOKING_ORIGIN_HOSTS.find((h) => h === booking.originHost) ?? null,
    locale: resolveGuestNoticeLocale(booking.locale),
  };
}

function withProposedStartsV2(
  after: AvailabilitySnapshotV2,
  group: ClosureImpactGroup,
  tablesOf: ReadonlyMap<string, readonly string[]>,
  occupancy: Occupancy,
  now: Date
): { group: ClosureImpactGroup; standing: readonly ReservationSlim[] } {
  const placed = group.reservations.reduce(
    (acc, r) => {
      const bookingTables = tablesOf.get(r.id) ?? [];
      const target = moveTargetV2(after, group.date, r, bookingTables, now);
      const taken =
        target !== null &&
        bookingTables.some((tableId) =>
          checkTableConflict(
            tableId,
            target.startTime,
            target.endTime,
            acc.standing.filter((s) => s.id !== r.id),
            occupancy.holds,
            now,
            conflictBufferAtV2(after, target.startTime)
          )
        );
      const landed = taken ? null : target;
      const standing = landed
        ? acc.standing.map((s) =>
            s.id === r.id ? { ...s, startTime: landed.startTime, endTime: landed.endTime } : s
          )
        : acc.standing;
      return {
        standing,
        reservations: [
          ...acc.reservations,
          { ...r, proposedStart: landed?.startTime.toISOString() ?? null },
        ],
      };
    },
    { standing: occupancy.reservations, reservations: [] as ClosureImpactReservation[] }
  );
  return { group: { ...group, reservations: placed.reservations }, standing: placed.standing };
}

function tablesByBooking(
  bookings: readonly ImpactBooking[]
): ReadonlyMap<string, readonly string[]> {
  return new Map(bookings.map((b) => [b.id, b.occupiedTableIds ?? (b.tableId ? [b.tableId] : [])]));
}

function computeClosureImpactV2(input: {
  timezone: string;
  config: AvailabilityConfigV2;
  sectionMembership: ReadonlyMap<string, readonly string[]>;
  target: ClosureTargetV2;
  alongside?: ClosureAlongsideV2;
  bookings: readonly ImpactBooking[];
  now?: Date;
  occupancy?: Occupancy;
}): ClosureImpact {
  const { timezone, config, sectionMembership, target, alongside, bookings } = input;
  const before: AvailabilitySnapshotV2 = {
    timezone,
    config: {
      ...config,
      availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, sectionMembership),
    },
    sectionMembership,
  };
  const nextConfig = withClosureV2(config, target, alongside);
  const after: AvailabilitySnapshotV2 = {
    timezone,
    config: {
      ...nextConfig,
      availabilityBlocks: expandSectionBlocks(nextConfig.availabilityBlocks, sectionMembership),
    },
    sectionMembership,
  };
  const replaced = new Set([
    ...(alongside?.removeExceptions ?? []),
    ...(alongside?.removeBlocks ?? []),
    ...(alongside?.upsertExceptions.map((e) => e.id) ?? []),
    ...(alongside?.upsertBlocks.map((b) => b.id) ?? []),
  ]);
  const kind = kindOfTargetV2(target);
  const targetId = targetIdOf(target);
  const byDate = new Map<string, ClosureImpactReservation[]>();
  for (const booking of bookings) {
    const verdict = assessV2(before, after, targetId, booking, replaced);
    if (!verdict) continue;
    const date = booking.date.toISOString().slice(0, 10);
    const list = byDate.get(date) ?? [];
    list.push(toImpactReservation(booking, verdict.runsInto));
    byDate.set(date, list);
  }
  const rawGroups: ClosureImpactGroup[] = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const sorted = [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));
      return {
        groupKey: `${date}:${kind}`,
        date,
        kind,
        covers: sorted.reduce((sum, r) => sum + r.partySize, 0),
        depositsHeld: sorted.filter((r) => r.deposit !== null).length,
        reservations: sorted,
      };
    });

  const tablesOf = tablesByBooking(bookings);
  const occ: Occupancy = input.occupancy ?? {
    reservations: bookings.flatMap((b) =>
      b.tableId
        ? [
            {
              id: b.id,
              tableId: b.tableId,
              ...(b.occupiedTableIds ? { occupiedTableIds: b.occupiedTableIds } : {}),
              startTime: b.startTime,
              endTime: b.endTime,
              partySize: b.partySize,
            },
          ]
        : []
    ),
    holds: [],
  };
  const now = input.now ?? new Date();
  let standing = occ.reservations;
  const groups = rawGroups.map((group) => {
    if (group.kind !== "shortened") return group;
    const placed = withProposedStartsV2(
      after,
      group,
      tablesOf,
      { ...occ, reservations: standing },
      now
    );
    standing = placed.standing;
    return placed.group;
  });
  return {
    reservations: groups.reduce((s, g) => s + g.reservations.length, 0),
    covers: groups.reduce((s, g) => s + g.covers, 0),
    depositsHeld: groups.reduce((s, g) => s + g.depositsHeld, 0),
    groups,
  };
}

function scanRangeV2(target: ClosureTargetV2, today: string): { from: string; to: string } | null {
  const { startsOn, endsOn } = targetDatesOf(target);
  const earliest = addDays(today, -1);
  const from = startsOn > earliest ? startsOn : earliest;
  if (endsOn && endsOn > addDays(from, SCOPE_HORIZON_DAYS)) return null;
  return { from, to: endsOn ?? addDays(from, SCOPE_HORIZON_DAYS) };
}

async function loadOccupancyV2(
  tx: ImpactDbV2,
  venueId: string,
  tableIds: readonly string[],
  range: { from: string; to: string },
  now: Date
): Promise<Occupancy> {
  if (tableIds.length === 0) return { reservations: [], holds: [] };
  const date = { gte: toDbDate(addDays(range.from, -1)), lte: toDbDate(addDays(range.to, 1)) };
  const ids = [...tableIds];
  const tableFilter = {
    OR: [
      { tableId: { in: ids } },
      { combination: { members: { some: { tableId: { in: ids } } } } },
    ],
  };
  const [rawReservations, rawHolds] = await Promise.all([
    tx.reservation.findMany({
      where: {
        venueId,
        ...tableFilter,
        date,
        status: { notIn: [...NOT_BOOKED_STATUSES] },
      },
      select: {
        id: true,
        tableId: true,
        combination: { select: { members: { select: { tableId: true } } } },
        startTime: true,
        endTime: true,
        status: true,
        updatedAt: true,
        partySize: true,
      },
    }),
    tx.reservationHold.findMany({
      where: { venueId, ...tableFilter, date, expiresAt: activeHoldWindow(now) },
      select: {
        id: true,
        tableId: true,
        combination: { select: { members: { select: { tableId: true } } } },
        startTime: true,
        endTime: true,
        partySize: true,
        expiresAt: true,
      },
    }),
  ]);
  return {
    reservations: rawReservations.map(({ combination, status, updatedAt, ...row }) => ({
      ...row,
      endTime: tableTakenUntil({ status, endTime: row.endTime, updatedAt }),
      occupiedTableIds: occupiedTableIdsOf({ tableId: row.tableId, combination }),
    })),
    holds: rawHolds.map(({ combination, ...row }) => ({
      ...row,
      occupiedTableIds: occupiedTableIdsOf({ tableId: row.tableId, combination }),
    })),
  };
}

export type ClosureImpactOutcomeV2 =
  | {
      kind: "ok";
      impact: ClosureImpact;
      /** Every table of each booking read, joined ones included. */
      tablesOf: ReadonlyMap<string, readonly string[]>;
      /** Bookings whose deposit a cancel must settle: refund the money, or release a saved card. */
      toSettle: ReadonlySet<string>;
    }
  | { kind: "not_found" }
  | { kind: "too_long" }
  | { kind: "invalid"; issues: (ConfigIssueV2 | ReferenceIssue)[] };

export async function impactInTransactionV2(
  tx: ImpactDbV2,
  venueId: string,
  state: ConfigStateV2,
  target: ClosureTargetV2,
  now: Date,
  alongside?: ClosureAlongsideV2
): Promise<ClosureImpactOutcomeV2> {
  const [tables, sections] = await Promise.all([
    tx.table.findMany({ where: { venueId }, select: { id: true } }),
    loadSectionIndex(tx, venueId),
  ]);
  const next = withClosureV2(state.effective, target, alongside);
  const issues: (ConfigIssueV2 | ReferenceIssue)[] = [
    ...validateConfigV2(next, { venueMaxPartySize: state.venueMaxPartySize ?? null }),
    ...referenceIssuesV2(next, new Set(tables.map((t) => t.id)), sections.ids),
  ];
  if (issues.length > 0) return { kind: "invalid", issues };

  const range = scanRangeV2(target, civilDateIn(now, state.timezone));
  if (!range) return { kind: "too_long" };

  const rows = await tx.reservation.findMany({
    where: {
      venueId,
      date: { gte: toDbDate(range.from), lte: toDbDate(range.to) },
      ...stillToServeWhere(now),
      status: { notIn: [...NOT_BOOKED_STATUSES] },
    },
    select: {
      id: true,
      eventId: true,
      tableId: true,
      combination: { select: { members: { select: { tableId: true } } } },
      date: true,
      startTime: true,
      endTime: true,
      partySize: true,
      guestName: true,
      originHost: true,
      locale: true,
      deposit: {
        select: {
          amountCents: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeSetupIntentId: true,
          refundAmountCents: true,
          postCaptureRefundCents: true,
        },
      },
    },
  });
  const bookings: ImpactBooking[] = rows.map(
    ({ deposit, combination, eventId: _eventId, ...row }) => ({
      ...row,
      occupiedTableIds: occupiedTableIdsOf({ tableId: row.tableId, combination }),
      heldDeposit:
        deposit?.stripePaymentIntentId && owesRefund(deposit)
          ? { amountCents: refundOwedCents(deposit), currency: deposit.currency }
          : null,
    })
  );
  const tableIds = [
    ...new Set(bookings.flatMap((b) => b.occupiedTableIds ?? (b.tableId ? [b.tableId] : []))),
  ];
  const expanded = normalizeConfigV2WithBlocks(state.effective, sections);
  const occupancy = await loadOccupancyV2(tx, venueId, tableIds, range, now);
  const impactOf = (booked: ImpactBooking[]) =>
    computeClosureImpactV2({
      timezone: state.timezone,
      config: state.effective,
      sectionMembership: sections.membership,
      target,
      alongside,
      bookings: booked,
      now,
      occupancy,
    });
  let impact = impactOf(bookings);
  const kept = await depositsStayingWithEvent(
    tx,
    venueId,
    rows.filter((r) => r.deposit),
    new Set(impact.groups.flatMap((g) => g.reservations.map((r) => r.id)))
  );
  if (kept.size > 0) {
    impact = impactOf(bookings.map((b) => (kept.has(b.id) ? { ...b, heldDeposit: null } : b)));
  }
  void expanded;
  return {
    kind: "ok",
    impact,
    tablesOf: tablesByBooking(bookings),
    toSettle: new Set(rows.flatMap((r) => (r.deposit && owesRefund(r.deposit) ? [r.id] : []))),
  };
}

async function impactWithGivenBackV2(
  db: StoreDbV2 & ImpactDbV2,
  venueId: string,
  state: ConfigStateV2,
  target: ClosureTargetV2,
  now: Date,
  alongside?: ClosureAlongsideV2
): Promise<ClosureImpactOutcomeV2> {
  const found = await impactInTransactionV2(db, venueId, state, target, now, alongside);
  if (found.kind !== "ok") return found;
  if (alongside?.replaces) {
    const given = await givenBackGuestsV2(db, {
      venueId,
      stored: state.stored,
      replaced: alongside.replaces,
      next: target,
      today: civilDateIn(now, state.timezone),
      now,
      timezone: state.timezone,
      sectionMembership: state.sectionMembership,
    });
    if (given) {
      return {
        ...found,
        impact: { ...found.impact, givenBack: { guests: given.outcomeIds.length } },
      };
    }
  }
  return found;
}

export async function getClosureImpactV2(
  venueId: string,
  target: ClosureTargetV2,
  now: Date,
  client: StoreClient = prisma,
  alongside?: ClosureAlongsideV2
): Promise<ClosureImpactOutcomeV2> {
  return inVenueTransaction(client, venueId, async (tx) => {
    const db = tx as unknown as StoreDbV2 & ImpactDbV2;
    const state = await loadConfigStateV2(db, venueId, now);
    if (!state) return { kind: "not_found" as const };
    return impactWithGivenBackV2(db, venueId, state, target, now, alongside);
  });
}

export const closureImpactService = {
  impactV2: getClosureImpactV2,
};
