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
} from "@mbe/availability";
import { BOOKING_ORIGIN_HOSTS, resolveGuestNoticeLocale } from "@mbe/types";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  ClosureAlongside,
  ClosureAlongsideV2,
  ClosureImpact,
  ClosureImpactGroup,
  ClosureImpactKind,
  ClosureImpactReservation,
  ClosureTargetV2,
  DateException,
  DateRule,
  ReopenSeen,
} from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import { strandReasonV2 } from "./availability-config-checks.js";
import { normalizeConfigV2WithBlocks, referenceIssuesV2 } from "./availability-config-plan-v2.js";
import type { ReferenceIssue } from "./availability-config-plan.js";
import { stillToServeWhere } from "./availability-config.js";
import { loadConfigStateV2, type ConfigStateV2, type StoreDbV2 } from "./availability-config-v2.js";
import { civilDateIn } from "./availability-migration.js";
import { owesRefund, refundOwedCents } from "./closure-deposit.js";
import { givenBackGuestsV2 } from "./closure-given-back.js";
import type { ImpactBooking, Occupancy } from "./closure-impact.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { loadSectionIndex } from "./section-index.js";
import {
  activeHoldWindow,
  checkTableConflict,
  NOT_BOOKED_STATUSES,
  type ReservationSlim,
} from "./slot-rules.js";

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
const ALL_CHANNELS = ["online", "phone", "waitlist"] as const;
const WHOLE_DAY_END = 2 * MINUTES_PER_DAY;
const toDbDate = (d: string): Date => new Date(`${d}T00:00:00.000Z`);

/** Converts a V1 `DateRule` (closure / special_hours / tonight) to a V2 `ClosureTargetV2`, preserving `id`. */
export function v1RuleToClosureTargetV2(rule: DateRule): ClosureTargetV2 | null {
  if (rule.kind === "skip") return null;
  if (rule.kind === "use_schedule") {
    return {
      kind: "exception",
      exception: {
        id: rule.id,
        kind: "use_schedule",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? null,
        scheduleId: rule.useScheduleId,
        source: "manual",
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
      },
    };
  }
  if (rule.kind === "special_hours") {
    return {
      kind: "exception",
      exception: {
        id: rule.id,
        kind: "different_hours",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? rule.startsOn,
        services: {
          version: 1,
          services: rule.payload.services.map((s) => ({
            venueServiceId: s.venueServiceId,
            opensAt: s.opensAt,
            lastSeatingAt: s.lastSeatingAt,
            closesAt: s.closesAt,
            seating: s.seating,
            bookingTypes: [...s.bookingTypes],
          })),
        },
        source: "manual",
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
      },
    };
  }
  if (rule.kind === "tonight") {
    if ("pacing" in rule.payload) {
      return {
        kind: "exception",
        exception: {
          id: rule.id,
          kind: "different_hours",
          startsOn: rule.startsOn,
          endsOn: rule.startsOn,
          services: null,
          pacingCap: rule.payload.pacing.covers,
          source: "tonight",
          expiresAt: rule.expiresAt ?? null,
          guestMessage: rule.guestMessage ?? null,
          staffNote: rule.staffNote ?? null,
        },
      };
    }
    const window =
      "closeAt" in rule.payload
        ? { version: 1 as const, from: rule.payload.closeAt, to: WHOLE_DAY_END }
        : rule.payload.stop.from <= 0 && rule.payload.stop.to >= WHOLE_DAY_END
          ? null
          : { version: 1 as const, from: rule.payload.stop.from, to: rule.payload.stop.to };
    const base = {
      id: rule.id,
      startsOn: rule.startsOn,
      endsOn: rule.startsOn,
      repeatWeekdays: [] as number[],
      excludedDates: [] as string[],
      window,
      source: "tonight" as const,
      expiresAt: rule.expiresAt ?? null,
      guestMessage: rule.guestMessage ?? null,
      staffNote: rule.staffNote ?? null,
    };
    if (rule.targetKind === "service" && rule.venueServiceId) {
      return {
        kind: "block",
        block: { ...base, targetKind: "service", venueServiceId: rule.venueServiceId },
      };
    }
    if (rule.targetKind === "booking") {
      const channels =
        rule.bookingTypes && rule.bookingTypes.length > 0
          ? [...rule.bookingTypes]
          : [...ALL_CHANNELS];
      return { kind: "block", block: { ...base, targetKind: "channel", channels } };
    }
    if (rule.targetKind === "tables") {
      if (rule.sectionId) {
        return {
          kind: "block",
          block: { ...base, targetKind: "section", sectionId: rule.sectionId },
        };
      }
      return {
        kind: "block",
        block: { ...base, targetKind: "table", tableIds: [...(rule.tableIds ?? [])] },
      };
    }
    return { kind: "block", block: { ...base, targetKind: "venue" } };
  }

  // kind === "closure"
  if (
    rule.targetKind === "venue" &&
    rule.window == null &&
    rule.repeat == null &&
    rule.endsOn != null
  ) {
    return {
      kind: "exception",
      exception: {
        id: rule.id,
        kind: "closed",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn,
        source: "manual",
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
      },
    };
  }
  const base = {
    id: rule.id,
    startsOn: rule.startsOn,
    endsOn: rule.endsOn ?? null,
    repeatWeekdays: rule.repeat ? [...rule.repeat.weekdays] : [],
    excludedDates: [] as string[],
    window: rule.window
      ? { version: 1 as const, from: rule.window.from, to: rule.window.to }
      : null,
    source: rule.origin === "pause" ? ("pause" as const) : ("manual" as const),
    guestMessage: rule.guestMessage ?? null,
    staffNote: rule.staffNote ?? null,
  };
  if (rule.targetKind === "service" && rule.venueServiceId) {
    return {
      kind: "block",
      block: { ...base, targetKind: "service", venueServiceId: rule.venueServiceId },
    };
  }
  if (rule.targetKind === "booking") {
    const channels =
      rule.bookingTypes && rule.bookingTypes.length > 0
        ? [...rule.bookingTypes]
        : [...ALL_CHANNELS];
    return { kind: "block", block: { ...base, targetKind: "channel", channels } };
  }
  if (rule.targetKind === "tables") {
    if (rule.sectionId) {
      return {
        kind: "block",
        block: { ...base, targetKind: "section", sectionId: rule.sectionId },
      };
    }
    return {
      kind: "block",
      block: { ...base, targetKind: "table", tableIds: [...(rule.tableIds ?? [])] },
    };
  }
  return { kind: "block", block: { ...base, targetKind: "venue" } };
}

/** Converts a V1 `ClosureAlongside` into its V2 equivalent against the venue's stored V2 rows. */
export function v1AlongsideToV2(
  alongside: ClosureAlongside,
  stored: AvailabilityConfigV2
): ClosureAlongsideV2 | null {
  const upsertExceptions: DateException[] = [];
  const upsertBlocks: AvailabilityBlock[] = [];
  for (const rule of alongside.upsert) {
    const converted = v1RuleToClosureTargetV2(rule);
    if (!converted) return null;
    if (converted.kind === "exception") upsertExceptions.push(converted.exception);
    else upsertBlocks.push(converted.block);
  }
  const excIds = new Set(stored.dateExceptions.map((e) => e.id));
  const blkIds = new Set(stored.availabilityBlocks.map((b) => b.id));
  const removeExceptions: string[] = [];
  const removeBlocks: string[] = [];
  for (const id of alongside.remove) {
    if (excIds.has(id)) {
      removeExceptions.push(id);
    } else if (blkIds.has(id)) {
      removeBlocks.push(id);
    } else {
      const rep =
        alongside.replaces?.id === id ? v1RuleToClosureTargetV2(alongside.replaces) : null;
      if (rep?.kind === "exception") removeExceptions.push(id);
      else removeBlocks.push(id);
    }
  }
  let replaces: ClosureTargetV2 | undefined;
  if (alongside.replaces) {
    const converted = v1RuleToClosureTargetV2(alongside.replaces);
    if (!converted) return null;
    replaces = converted;
  }
  return {
    upsertExceptions,
    removeExceptions,
    upsertBlocks,
    removeBlocks,
    ...(replaces ? { replaces } : {}),
  };
}

/** Converts a V1 `ReopenSeen` (`{ rule, children }`) to a V2 `ClosureTargetV2`. */
export function v1SeenToTargetV2(seen: ReopenSeen): ClosureTargetV2 | null {
  const target = v1RuleToClosureTargetV2(seen.rule);
  if (!target) return null;
  if (target.kind === "block" && seen.children.length > 0) {
    const skips = seen.children
      .filter((c) => c.kind === "skip")
      .map((c) => c.startsOn)
      .sort();
    if (skips.length > 0) {
      return { kind: "block", block: { ...target.block, excludedDates: skips } };
    }
  }
  return target;
}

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

export function withAlongsideV2(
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

/** V2 counterpart of `moveTarget` in `closure-command-plan.ts`. */
export function moveTargetV2(
  after: AvailabilitySnapshotV2,
  serviceDate: string,
  booking: Pick<ClosureImpactReservation, "startTime" | "endTime">,
  now: Date
): { startTime: Date; endTime: Date } | null {
  const start = new Date(booking.startTime);
  const durationMin = (Date.parse(booking.endTime) - start.getTime()) / MS_PER_MINUTE;
  const startMin = wallMinutes(start, serviceDate, after.timezone);
  const nowMin = wallMinutes(now, serviceDate, after.timezone);
  const day = resolveDayV2(after, serviceDate);
  // Tonight stop_window (not close_early to 2880) only stops new seatings, not runs-into.
  const stopWindowIds = new Set(
    after.config.availabilityBlocks
      .filter((b) => b.source === "tonight" && b.window != null && b.window.to < WHOLE_DAY_END)
      .map((b) => b.id)
  );
  const spanOf = (band: { ruleId: string }): number =>
    stopWindowIds.has(band.ruleId) ? 1 : durationMin;

  const candidates = day.services.flatMap((s) => {
    const bands = day.closures.filter(
      (c) =>
        c.targetKind === "venue" ||
        (c.targetKind === "service" && c.venueServiceId === s.venueServiceId)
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
  if (strandReasonV2(before, booking) !== null) return null;
  if (strandReasonV2(after, booking) !== null) return { runsInto: false };

  const date = booking.date.toISOString().slice(0, 10);
  const startMin = wallMinutes(booking.startTime, date, after.timezone);
  const endMin = wallMinutes(booking.endTime, date, after.timezone);
  const dayAfter = resolveDayV2(after, date);
  const dayBefore = resolveDayV2(before, date);
  const servedBefore = dayBefore.services.filter(
    (s) => s.opensAt <= startMin && startMin < s.closesAt
  );
  const servedIds = new Set(servedBefore.map((s) => s.venueServiceId));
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
  tableOf: ReadonlyMap<string, string | null>,
  occupancy: Occupancy,
  now: Date
): { group: ClosureImpactGroup; standing: readonly ReservationSlim[] } {
  const placed = group.reservations.reduce(
    (acc, r) => {
      const target = moveTargetV2(after, group.date, r, now);
      const tableId = tableOf.get(r.id) ?? null;
      const taken =
        target !== null &&
        tableId !== null &&
        checkTableConflict(
          tableId,
          target.startTime,
          target.endTime,
          acc.standing.filter((s) => s.id !== r.id),
          occupancy.holds,
          now,
          conflictBufferAtV2(after, target.startTime)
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

  const tableOf = new Map(bookings.map((b) => [b.id, b.tableId]));
  const occ: Occupancy = input.occupancy ?? {
    reservations: bookings.flatMap((b) =>
      b.tableId
        ? [
            {
              id: b.id,
              tableId: b.tableId,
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
      tableOf,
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
  const [reservations, holds] = await Promise.all([
    tx.reservation.findMany({
      where: {
        venueId,
        tableId: { in: [...tableIds] },
        date,
        status: { notIn: [...NOT_BOOKED_STATUSES] },
      },
      select: { id: true, tableId: true, startTime: true, endTime: true, partySize: true },
    }),
    tx.reservationHold.findMany({
      where: { venueId, tableId: { in: [...tableIds] }, date, expiresAt: activeHoldWindow(now) },
      select: {
        id: true,
        tableId: true,
        startTime: true,
        endTime: true,
        partySize: true,
        expiresAt: true,
      },
    }),
  ]);
  return { reservations, holds };
}

export type ClosureImpactOutcomeV2 =
  | { kind: "ok"; impact: ClosureImpact }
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
      tableId: true,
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
  const bookings: ImpactBooking[] = rows.map(({ deposit, ...row }) => ({
    ...row,
    heldDeposit:
      deposit && owesRefund(deposit)
        ? { amountCents: refundOwedCents(deposit), currency: deposit.currency }
        : null,
  }));
  const tableIds = [...new Set(bookings.flatMap((b) => (b.tableId ? [b.tableId] : [])))];
  const expanded = normalizeConfigV2WithBlocks(state.effective, sections);
  const impact = computeClosureImpactV2({
    timezone: state.timezone,
    config: state.effective,
    sectionMembership: sections.membership,
    target,
    alongside,
    bookings,
    now,
    occupancy: await loadOccupancyV2(tx, venueId, tableIds, range, now),
  });
  void expanded;
  return { kind: "ok", impact };
}

export async function impactWithGivenBackV2(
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
    });
    if (given) {
      return {
        kind: "ok",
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
