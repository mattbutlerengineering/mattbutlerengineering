/**
 * Venue-level time-upgrade pause controls, live changed-reservation view, and
 * aggregate non-PII pilot reporting (#13124, part of #13115).
 *
 * Guarantees:
 * - Switching `venues.time_upgrade_mode` locks the `venues` row `FOR UPDATE`,
 *   serializing cleanly with `bookSlot`'s `FOR SHARE` lock in `time-upgrade-matcher.ts`.
 *   Any queued or in-flight upgrade re-reads `time_upgrade_mode` inside its guard
 *   and aborts cleanly without mutating reservations, authorizations, events, or
 *   notification intents.
 * - Pausing (`DISABLED`) never cancels/reverts confirmed reservations, never blocks
 *   guest withdrawals (`time-upgrade-authorization.ts`), and never cancels or drops
 *   existing notification follow-up rows.
 * - Aggregate pilot reporting is strictly non-PII and partitions preferred-time
 *   matches, direct fills, subsequent reservations (vacated slots filled after a move),
 *   and completed covers into disjoint buckets so nothing is double-counted.
 */
import type { Prisma } from "../generated/prisma/index.js";
import {
  toDateString,
  type ManagedTimeUpgradeSummary,
  type ReservationTimeUpgradeStatus,
  type SlotAlertStatus,
  type TimeUpgradeAuthorizationCounts,
  type TimeUpgradeChangeReason,
  type TimeUpgradeChangeSummary,
  type TimeUpgradeCompletedCoverCounts,
  type TimeUpgradeMode,
  type TimeUpgradeNotificationCounts,
  type TimeUpgradeNotificationStatus,
  type TimeUpgradeOpeningEventOutcome,
  type TimeUpgradePilotDayReport,
  type TimeUpgradePilotReport,
  type TimeUpgradePreferredMatchCounts,
  type VenueTimeUpgradeSettings,
} from "@mbe/types";
import { currentServiceDay } from "./current-service-day.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { defaultWindowStart } from "./lost-demand-report.js";
import { NOT_BOOKED_STATUSES, venueLocalDateString } from "./slot-rules.js";
import { TIME_UPGRADE_SYSTEM_ACTOR } from "./time-upgrade-matcher.js";
import {
  mergeNotificationDeliveryMeta,
  parseNotificationDeliveryMeta,
} from "./time-upgrade-notifications.js";

export interface ChangeRowInput {
  id: string;
  reservationId: string;
  serviceDate: string;
  status: ReservationTimeUpgradeStatus;
  originalStartTime: Date;
  originalEndTime: Date;
  targetStartTime: Date;
  targetEndTime: Date;
  targetLocalTime: string;
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  authorizedAt: Date;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  expiredAt: Date | null;
  expiredReason: string | null;
  consumedAt: Date | null;
  reservation: {
    startTime: Date;
    endTime: Date;
    tableId: string;
    status: string;
  };
  notification: {
    status: TimeUpgradeNotificationStatus;
    attempts: number;
    lastError: string | null;
    sentAt: Date | null;
    updatedAt: Date;
    payload?: unknown;
  } | null;
}

export interface PilotReportInput {
  venueId: string;
  from: string;
  to: string;
  timeUpgradeMode: TimeUpgradeMode;
  openingEvents: ReadonlyArray<{
    serviceDate: string;
    outcome: TimeUpgradeOpeningEventOutcome;
  }>;
  authorizations: ReadonlyArray<{
    id: string;
    reservationId: string;
    serviceDate: string;
    status: ReservationTimeUpgradeStatus;
    originalStartTime: Date;
    originalEndTime: Date;
    originalTableId: string | null;
    consumedAt: Date | null;
  }>;
  notifications: ReadonlyArray<{
    serviceDate: string;
    status: TimeUpgradeNotificationStatus;
  }>;
  reservations: ReadonlyArray<{
    id: string;
    serviceDate: string;
    tableId: string;
    startTime: Date;
    endTime: Date;
    partySize: number;
    status: string;
    source?: string | null;
    createdAt: Date;
  }>;
  slotAlerts?: ReadonlyArray<{
    serviceDate: string;
    status: SlotAlertStatus;
    notifiedAt: Date | null;
  }>;
}

function emptyPreferredMatches(): TimeUpgradePreferredMatchCounts {
  return {
    moved: 0,
    observedMatch: 0,
    observedNoMatch: 0,
    noMatch: 0,
    stale: 0,
    skippedRecursion: 0,
  };
}

function emptyCompletedCovers(): TimeUpgradeCompletedCoverCounts {
  return { total: 0, upgraded: 0, direct: 0, subsequent: 0 };
}

function emptyAuthorizations(): TimeUpgradeAuthorizationCounts {
  return { active: 0, consumed: 0, withdrawn: 0, expired: 0 };
}

function emptyNotifications(): TimeUpgradeNotificationCounts {
  return { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
}

function emptyDayReport(serviceDate: string): TimeUpgradePilotDayReport {
  return {
    serviceDate,
    preferredTimeMatches: emptyPreferredMatches(),
    directFills: 0,
    subsequentReservations: 0,
    futureRequestOffers: 0,
    futureRequestClaims: 0,
    futureRequestCompletedCovers: 0,
    completedCovers: emptyCompletedCovers(),
    authorizations: emptyAuthorizations(),
    notifications: emptyNotifications(),
  };
}

function reasonForStatus(row: ChangeRowInput): {
  reason: TimeUpgradeChangeReason;
  detailReason: string | null;
  changedAt: Date;
} {
  switch (row.status) {
    case "CONSUMED":
      return {
        reason: "time_upgrade_moved",
        detailReason: null,
        changedAt: row.consumedAt ?? row.authorizedAt,
      };
    case "WITHDRAWN":
      return {
        reason: "time_upgrade_withdrawn",
        detailReason: row.withdrawalReason,
        changedAt: row.withdrawnAt ?? row.authorizedAt,
      };
    case "EXPIRED":
      return {
        reason: "time_upgrade_expired",
        detailReason: row.expiredReason,
        changedAt: row.expiredAt ?? row.authorizedAt,
      };
    case "ACTIVE":
      return {
        reason: "time_upgrade_authorized",
        detailReason: null,
        changedAt: row.authorizedAt,
      };
  }
}

/**
 * Pure mapper from a venue-scoped authorization row (+ optional original table id
 * read from `reservation_events`) to the non-PII host live-view summary.
 */
export function deriveChangeSummary(
  row: ChangeRowInput,
  originalTableId: string | null
): TimeUpgradeChangeSummary {
  const { reason, detailReason, changedAt } = reasonForStatus(row);
  const consistent =
    row.status === "CONSUMED"
      ? row.reservation.startTime.getTime() === row.targetStartTime.getTime() &&
        row.reservation.endTime.getTime() === row.targetEndTime.getTime()
      : true;

  return {
    authorizationId: row.id,
    reservationId: row.reservationId,
    serviceDate: row.serviceDate,
    status: row.status,
    originalStartTime: row.originalStartTime.toISOString(),
    originalEndTime: row.originalEndTime.toISOString(),
    currentStartTime: row.reservation.startTime.toISOString(),
    currentEndTime: row.reservation.endTime.toISOString(),
    targetStartTime: row.targetStartTime.toISOString(),
    targetEndTime: row.targetEndTime.toISOString(),
    targetLocalTime: row.targetLocalTime,
    ianaTimezone: row.ianaTimezone,
    partySize: row.partySize,
    durationMinutes: row.durationMinutes,
    originalTableId,
    currentTableId: row.reservation.tableId,
    reservationStatus: row.reservation.status,
    reason,
    detailReason,
    changedAt: changedAt.toISOString(),
    consistent,
    notification: row.notification
      ? (() => {
          const meta = parseNotificationDeliveryMeta(row.notification.payload);
          return {
            status: row.notification.status,
            attempts: row.notification.attempts,
            lastError: row.notification.lastError,
            sentAt: row.notification.sentAt ? row.notification.sentAt.toISOString() : null,
            updatedAt: row.notification.updatedAt.toISOString(),
            ...(meta.deliveredChannels ? { deliveredChannels: meta.deliveredChannels } : {}),
            ...(meta.failedChannels ? { failedChannels: meta.failedChannels } : {}),
            ...(meta.suppressedReason !== undefined
              ? { suppressedReason: meta.suppressedReason }
              : {}),
            ...(meta.manualFollowUp
              ? {
                  manualFollowUpAt: meta.manualFollowUp.resolvedAt,
                  manualFollowUpNote: meta.manualFollowUp.note ?? null,
                }
              : {}),
          };
        })()
      : null,
  };
}

/**
 * Pure zero-I/O pilot outcomes aggregator. Partitions reservations and completed
 * covers into disjoint buckets (upgraded / subsequent / direct) and keeps zero
 * Guest PII in inputs or outputs.
 */
export function summarizePilotOutcomes(input: Readonly<PilotReportInput>): TimeUpgradePilotReport {
  const days = new Map<string, TimeUpgradePilotDayReport>();
  const ensureDay = (serviceDate: string): TimeUpgradePilotDayReport => {
    let day = days.get(serviceDate);
    if (!day) {
      day = emptyDayReport(serviceDate);
      days.set(serviceDate, day);
    }
    return day;
  };

  const preferredTimeMatches = emptyPreferredMatches();
  const completedCovers = emptyCompletedCovers();
  const authorizations = emptyAuthorizations();
  const notifications = emptyNotifications();
  let directFills = 0;
  let subsequentReservations = 0;
  let futureRequestOffers = 0;
  let futureRequestClaims = 0;
  let futureRequestCompletedCovers = 0;

  for (const event of input.openingEvents) {
    const day = ensureDay(event.serviceDate);
    switch (event.outcome) {
      case "MATCHED_MOVED":
        preferredTimeMatches.moved += 1;
        day.preferredTimeMatches.moved += 1;
        break;
      case "OBSERVED_MATCH":
        preferredTimeMatches.observedMatch += 1;
        day.preferredTimeMatches.observedMatch += 1;
        break;
      case "OBSERVED_NO_MATCH":
        preferredTimeMatches.observedNoMatch += 1;
        day.preferredTimeMatches.observedNoMatch += 1;
        break;
      case "NO_MATCH":
        preferredTimeMatches.noMatch += 1;
        day.preferredTimeMatches.noMatch += 1;
        break;
      case "STALE":
        preferredTimeMatches.stale += 1;
        day.preferredTimeMatches.stale += 1;
        break;
      case "SKIPPED_RECURSION":
        preferredTimeMatches.skippedRecursion += 1;
        day.preferredTimeMatches.skippedRecursion += 1;
        break;
    }
  }

  const upgradedReservationIds = new Set<string>();
  const vacatedSlotsByDate = new Map<
    string,
    Array<{
      tableId: string;
      startMs: number;
      endMs: number;
      consumedMs: number;
      sourceReservationId: string;
    }>
  >();

  for (const auth of input.authorizations) {
    const day = ensureDay(auth.serviceDate);
    switch (auth.status) {
      case "ACTIVE":
        authorizations.active += 1;
        day.authorizations.active += 1;
        break;
      case "CONSUMED":
        authorizations.consumed += 1;
        day.authorizations.consumed += 1;
        upgradedReservationIds.add(auth.reservationId);
        if (auth.originalTableId && auth.consumedAt) {
          const slots = vacatedSlotsByDate.get(auth.serviceDate) ?? [];
          slots.push({
            tableId: auth.originalTableId,
            startMs: auth.originalStartTime.getTime(),
            endMs: auth.originalEndTime.getTime(),
            consumedMs: auth.consumedAt.getTime(),
            sourceReservationId: auth.reservationId,
          });
          vacatedSlotsByDate.set(auth.serviceDate, slots);
        }
        break;
      case "WITHDRAWN":
        authorizations.withdrawn += 1;
        day.authorizations.withdrawn += 1;
        break;
      case "EXPIRED":
        authorizations.expired += 1;
        day.authorizations.expired += 1;
        break;
    }
  }

  for (const notif of input.notifications) {
    const day = ensureDay(notif.serviceDate);
    switch (notif.status) {
      case "PENDING":
        notifications.pending += 1;
        day.notifications.pending += 1;
        break;
      case "PROCESSING":
        notifications.processing += 1;
        day.notifications.processing += 1;
        break;
      case "SENT":
        notifications.sent += 1;
        day.notifications.sent += 1;
        break;
      case "FAILED":
        notifications.failed += 1;
        day.notifications.failed += 1;
        break;
      case "CANCELLED":
        notifications.cancelled += 1;
        day.notifications.cancelled += 1;
        break;
    }
  }

  const notBooked = new Set<string>(NOT_BOOKED_STATUSES);

  for (const res of input.reservations) {
    if (notBooked.has(res.status)) continue;

    const day = ensureDay(res.serviceDate);
    const isUpgraded = upgradedReservationIds.has(res.id);
    const slots = vacatedSlotsByDate.get(res.serviceDate) ?? [];
    const resStartMs = res.startTime.getTime();
    const resEndMs = res.endTime.getTime();
    const resCreatedMs = res.createdAt.getTime();

    const isSubsequent =
      !isUpgraded &&
      slots.some(
        (slot) =>
          slot.sourceReservationId !== res.id &&
          slot.tableId === res.tableId &&
          resCreatedMs >= slot.consumedMs &&
          resStartMs < slot.endMs &&
          resEndMs > slot.startMs
      );

    if (isSubsequent) {
      subsequentReservations += 1;
      day.subsequentReservations += 1;
    } else if (!isUpgraded) {
      directFills += 1;
      day.directFills += 1;
    }

    if (res.status === "COMPLETED") {
      completedCovers.total += res.partySize;
      day.completedCovers.total += res.partySize;
      if (isUpgraded) {
        completedCovers.upgraded += res.partySize;
        day.completedCovers.upgraded += res.partySize;
      } else if (isSubsequent) {
        completedCovers.subsequent += res.partySize;
        day.completedCovers.subsequent += res.partySize;
      } else {
        completedCovers.direct += res.partySize;
        day.completedCovers.direct += res.partySize;
      }
      if (res.source === "waitlist_backfill") {
        futureRequestCompletedCovers += res.partySize;
        day.futureRequestCompletedCovers += res.partySize;
      }
    }
  }

  for (const alert of input.slotAlerts ?? []) {
    const day = ensureDay(alert.serviceDate);
    if (alert.notifiedAt !== null || alert.status === "NOTIFIED" || alert.status === "CLAIMED") {
      futureRequestOffers += 1;
      day.futureRequestOffers += 1;
    }
    if (alert.status === "CLAIMED") {
      futureRequestClaims += 1;
      day.futureRequestClaims += 1;
    }
  }

  const byServiceDate = [...days.values()].sort((a, b) =>
    a.serviceDate.localeCompare(b.serviceDate)
  );

  return {
    venueId: input.venueId,
    from: input.from,
    to: input.to,
    timeUpgradeMode: input.timeUpgradeMode,
    preferredTimeMatches,
    directFills,
    subsequentReservations,
    futureRequestOffers,
    futureRequestClaims,
    futureRequestCompletedCovers,
    completedCovers,
    authorizations,
    notifications,
    byServiceDate,
  };
}

function readFromStateTableId(fromState: unknown): string | null {
  if (!fromState || typeof fromState !== "object" || Array.isArray(fromState)) return null;
  const tableId = (fromState as Record<string, unknown>).tableId;
  return typeof tableId === "string" && tableId.length > 0 ? tableId : null;
}

async function loadOriginalTableIds(
  venueId: string,
  reservationIds: readonly string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (reservationIds.length === 0) return map;

  const moveEvents = await prisma.reservationEvent.findMany({
    where: {
      venueId,
      reservationId: { in: [...reservationIds] },
      kind: "moved",
      actorType: TIME_UPGRADE_SYSTEM_ACTOR.type,
      actorId: TIME_UPGRADE_SYSTEM_ACTOR.id,
    },
    orderBy: [{ createdAt: "desc" }],
    select: {
      reservationId: true,
      fromState: true,
    },
  });

  for (const event of moveEvents) {
    if (map.has(event.reservationId)) continue;
    const tableId = readFromStateTableId(event.fromState);
    if (tableId) map.set(event.reservationId, tableId);
  }
  return map;
}

/**
 * Failed notices staff can still act on: the night is not over, the guest is still expected, and
 * nobody has followed up yet (#15186).
 */
async function countOpenFailures(
  client: SettingsClient,
  venueId: string,
  serviceDay: string
): Promise<number> {
  const failed = await client.reservationTimeUpgradeNotification.findMany({
    where: {
      venueId,
      status: "FAILED",
      authorization: { serviceDate: { gte: serviceDay } },
      reservation: { status: { in: ["PENDING", "CONFIRMED"] } },
    },
    select: { payload: true },
  });
  return failed.filter((n) => !parseNotificationDeliveryMeta(n.payload).manualFollowUp).length;
}

type SettingsClient = Pick<
  Prisma.TransactionClient,
  "reservationTimeUpgradeAuthorization" | "reservationTimeUpgradeNotification"
>;

async function buildSettingsSnapshot(
  client: SettingsClient,
  venue: {
    id: string;
    timeUpgradeMode: TimeUpgradeMode;
    hostEmergencyClose: boolean;
    updatedAt: Date;
  },
  canManage: boolean,
  serviceDay: string
): Promise<VenueTimeUpgradeSettings> {
  const [activeAuthorizations, pendingNotifications, failedNotifications] = await Promise.all([
    client.reservationTimeUpgradeAuthorization.count({
      where: { venueId: venue.id, status: "ACTIVE" },
    }),
    client.reservationTimeUpgradeNotification.count({
      where: { venueId: venue.id, status: { in: ["PENDING", "PROCESSING"] } },
    }),
    countOpenFailures(client, venue.id, serviceDay),
  ]);

  return {
    venueId: venue.id,
    timeUpgradeMode: venue.timeUpgradeMode,
    canManage,
    canPause: canManage || venue.hostEmergencyClose,
    activeAuthorizations,
    pendingNotifications,
    failedNotifications,
    updatedAt: venue.updatedAt.toISOString(),
  };
}

export type SetModeResult =
  | { ok: true; settings: VenueTimeUpgradeSettings }
  | { ok: false; status: 403 | 404; code: string; title: string; detail: string };

async function getSettings(input: {
  venueId: string;
  canManage: boolean;
}): Promise<VenueTimeUpgradeSettings | null> {
  const venue = await prisma.venue.findUnique({
    where: { id: input.venueId },
    select: {
      id: true,
      timeUpgradeMode: true,
      hostEmergencyClose: true,
      updatedAt: true,
    },
  });
  if (!venue) return null;
  return buildSettingsSnapshot(
    prisma,
    venue,
    input.canManage,
    await currentServiceDay(venue.id, new Date())
  );
}

/**
 * Updates `venues.time_upgrade_mode` under an exclusive `FOR UPDATE` row lock,
 * serializing with `bookSlot`'s `FOR SHARE` lock in `time-upgrade-matcher.ts`.
 */
async function setMode(input: {
  venueId: string;
  timeUpgradeMode: TimeUpgradeMode;
  canManage: boolean;
  isAdmin: boolean;
}): Promise<SetModeResult> {
  const canManage = input.canManage || input.isAdmin;

  const serviceDay = await currentServiceDay(input.venueId, new Date());

  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    const [locked] = await tx.$queryRaw<
      Array<{
        id: string;
        timeUpgradeMode: TimeUpgradeMode;
        hostEmergencyClose: boolean;
        updatedAt: Date;
      }>
    >`
      SELECT id,
             time_upgrade_mode::text AS "timeUpgradeMode",
             host_emergency_close AS "hostEmergencyClose",
             updated_at AS "updatedAt"
      FROM "venues"
      WHERE id = ${input.venueId}
      FOR UPDATE
    `;

    if (!locked) {
      return {
        ok: false,
        status: 404,
        code: "VENUE_NOT_FOUND",
        title: "Not Found",
        detail: "Venue not found",
      };
    }

    if (!canManage) {
      if (input.timeUpgradeMode !== "DISABLED" || !locked.hostEmergencyClose) {
        return {
          ok: false,
          status: 403,
          code: "FORBIDDEN",
          title: "Forbidden",
          detail:
            input.timeUpgradeMode === "DISABLED"
              ? "Hosts cannot pause time upgrades unless emergency close is enabled for this venue"
              : "Manager role required to enable or change time-upgrade mode",
        };
      }
    }

    const updated =
      locked.timeUpgradeMode === input.timeUpgradeMode
        ? locked
        : await tx.venue.update({
            where: { id: input.venueId },
            data: { timeUpgradeMode: input.timeUpgradeMode },
            select: {
              id: true,
              timeUpgradeMode: true,
              hostEmergencyClose: true,
              updatedAt: true,
            },
          });

    return {
      ok: true,
      settings: await buildSettingsSnapshot(tx, updated, canManage, serviceDay),
    };
  });
}

async function listChanges(input: {
  venueId: string;
  date?: string;
  reservationId?: string;
  status?: ReservationTimeUpgradeStatus;
  notificationStatus?: TimeUpgradeNotificationStatus;
}): Promise<TimeUpgradeChangeSummary[]> {
  const rows = await prisma.reservationTimeUpgradeAuthorization.findMany({
    where: {
      venueId: input.venueId,
      ...(input.date ? { serviceDate: input.date } : {}),
      ...(input.reservationId ? { reservationId: input.reservationId } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.notificationStatus ? { notification: { status: input.notificationStatus } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 200,
    select: {
      id: true,
      reservationId: true,
      serviceDate: true,
      status: true,
      originalStartTime: true,
      originalEndTime: true,
      targetStartTime: true,
      targetEndTime: true,
      targetLocalTime: true,
      ianaTimezone: true,
      partySize: true,
      durationMinutes: true,
      authorizedAt: true,
      withdrawnAt: true,
      withdrawalReason: true,
      expiredAt: true,
      expiredReason: true,
      consumedAt: true,
      reservation: {
        select: {
          startTime: true,
          endTime: true,
          tableId: true,
          status: true,
        },
      },
      notification: {
        select: {
          status: true,
          attempts: true,
          lastError: true,
          sentAt: true,
          updatedAt: true,
          payload: true,
        },
      },
    },
  });

  const consumedReservationIds = rows
    .filter((row) => row.status === "CONSUMED")
    .map((row) => row.reservationId);
  const origTableIds = await loadOriginalTableIds(input.venueId, consumedReservationIds);

  return rows.map((row) => deriveChangeSummary(row, origTableIds.get(row.reservationId) ?? null));
}

async function defaultWindow(
  venueId: string,
  now: Date = new Date()
): Promise<{ from: string; to: string }> {
  const venue = await prisma.venue.findUnique({
    where: { id: venueId },
    select: { ianaTimezone: true },
  });
  const to = venueLocalDateString(now, venue?.ianaTimezone ?? "UTC");
  return { from: defaultWindowStart(to), to };
}

async function getReport(input: {
  venueId: string;
  from: string;
  to: string;
}): Promise<TimeUpgradePilotReport | null> {
  const venue = await prisma.venue.findUnique({
    where: { id: input.venueId },
    select: { id: true, timeUpgradeMode: true },
  });
  if (!venue) return null;

  const fromDate = new Date(`${input.from}T00:00:00.000Z`);
  const toDate = new Date(`${input.to}T00:00:00.000Z`);

  const [openingEvents, authRows, notifRows, resRows, slotAlertRows] = await Promise.all([
    prisma.reservationTimeUpgradeOpeningEvent.findMany({
      where: {
        venueId: input.venueId,
        serviceDate: { gte: input.from, lte: input.to },
      },
      select: { serviceDate: true, outcome: true },
    }),
    prisma.reservationTimeUpgradeAuthorization.findMany({
      where: {
        venueId: input.venueId,
        serviceDate: { gte: input.from, lte: input.to },
      },
      select: {
        id: true,
        reservationId: true,
        serviceDate: true,
        status: true,
        originalStartTime: true,
        originalEndTime: true,
        consumedAt: true,
      },
    }),
    prisma.reservationTimeUpgradeNotification.findMany({
      where: {
        venueId: input.venueId,
        authorization: { serviceDate: { gte: input.from, lte: input.to } },
      },
      select: {
        status: true,
        authorization: { select: { serviceDate: true } },
      },
    }),
    prisma.reservation.findMany({
      where: {
        venueId: input.venueId,
        date: { gte: fromDate, lte: toDate },
      },
      // Strictly non-PII scheduling fields only.
      select: {
        id: true,
        date: true,
        tableId: true,
        startTime: true,
        endTime: true,
        partySize: true,
        status: true,
        source: true,
        createdAt: true,
      },
    }),
    prisma.slotAlert.findMany({
      where: {
        venueId: input.venueId,
        date: { gte: input.from, lte: input.to },
      },
      select: {
        date: true,
        status: true,
        notifiedAt: true,
      },
    }),
  ]);

  const consumedIds = authRows.filter((a) => a.status === "CONSUMED").map((a) => a.reservationId);
  const origTableIds = await loadOriginalTableIds(input.venueId, consumedIds);

  return summarizePilotOutcomes({
    venueId: input.venueId,
    from: input.from,
    to: input.to,
    timeUpgradeMode: venue.timeUpgradeMode,
    openingEvents,
    authorizations: authRows.map((a) => ({
      id: a.id,
      reservationId: a.reservationId,
      serviceDate: a.serviceDate,
      status: a.status,
      originalStartTime: a.originalStartTime,
      originalEndTime: a.originalEndTime,
      originalTableId: origTableIds.get(a.reservationId) ?? null,
      consumedAt: a.consumedAt,
    })),
    notifications: notifRows.map((n) => ({
      serviceDate: n.authorization.serviceDate,
      status: n.status,
    })),
    reservations: resRows.map((r) => ({
      id: r.id,
      serviceDate: toDateString(r.date),
      tableId: r.tableId,
      startTime: r.startTime,
      endTime: r.endTime,
      partySize: r.partySize,
      status: r.status,
      source: r.source,
      createdAt: r.createdAt,
    })),
    slotAlerts: slotAlertRows.map((a) => ({
      serviceDate: a.date,
      status: a.status,
      notifiedAt: a.notifiedAt,
    })),
  });
}

async function getManagedSummary(input: {
  venueId: string;
  reservationId: string;
}): Promise<ManagedTimeUpgradeSummary | null> {
  const row = await prisma.reservationTimeUpgradeAuthorization.findFirst({
    where: {
      venueId: input.venueId,
      reservationId: input.reservationId,
    },
    orderBy: [{ authorizedAt: "desc" }],
    select: {
      status: true,
      originalStartTime: true,
      originalEndTime: true,
      targetStartTime: true,
      targetEndTime: true,
      targetLocalTime: true,
      ianaTimezone: true,
      authorizedAt: true,
      consumedAt: true,
      withdrawnAt: true,
      expiredAt: true,
    },
  });
  if (!row) return null;

  const statusMap = {
    CONSUMED: { status: "moved" as const, changedAt: row.consumedAt ?? row.authorizedAt },
    ACTIVE: { status: "active" as const, changedAt: row.authorizedAt },
    WITHDRAWN: { status: "withdrawn" as const, changedAt: row.withdrawnAt ?? row.authorizedAt },
    EXPIRED: { status: "expired" as const, changedAt: row.expiredAt ?? row.authorizedAt },
  };
  const mapped = statusMap[row.status];

  return {
    status: mapped.status,
    originalStartTime: row.originalStartTime.toISOString(),
    originalEndTime: row.originalEndTime.toISOString(),
    targetStartTime: row.targetStartTime.toISOString(),
    targetEndTime: row.targetEndTime.toISOString(),
    targetLocalTime: row.targetLocalTime,
    ianaTimezone: row.ianaTimezone,
    changedAt: mapped.changedAt.toISOString(),
  };
}

export type AcknowledgeFollowUpResult =
  | { ok: true; change: TimeUpgradeChangeSummary }
  | { ok: false; status: 404 | 409; code: string; title: string; detail: string };

const CHANGE_ROW_SELECT = {
  id: true,
  reservationId: true,
  serviceDate: true,
  status: true,
  originalStartTime: true,
  originalEndTime: true,
  targetStartTime: true,
  targetEndTime: true,
  targetLocalTime: true,
  ianaTimezone: true,
  partySize: true,
  durationMinutes: true,
  authorizedAt: true,
  withdrawnAt: true,
  withdrawalReason: true,
  expiredAt: true,
  expiredReason: true,
  consumedAt: true,
  reservation: {
    select: {
      startTime: true,
      endTime: true,
      tableId: true,
      status: true,
    },
  },
  notification: {
    select: {
      id: true,
      status: true,
      attempts: true,
      lastError: true,
      sentAt: true,
      updatedAt: true,
      payload: true,
    },
  },
} as const;

/**
 * Records manual host follow-up for a failed or pending move notification
 * without overwriting provider delivery status (`FAILED` stays `FAILED` in
 * aggregate pilot metrics) (#13123).
 */
async function acknowledgeFollowUp(input: {
  venueId: string;
  authorizationId: string;
  actorId?: string | null;
  note?: string;
  now?: Date;
}): Promise<AcknowledgeFollowUpResult> {
  const now = input.now ?? new Date();
  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    const auth = await tx.reservationTimeUpgradeAuthorization.findFirst({
      where: { id: input.authorizationId, venueId: input.venueId },
      select: CHANGE_ROW_SELECT,
    });
    if (!auth || !auth.notification) {
      return {
        ok: false,
        status: 404,
        code: "NOTIFICATION_NOT_FOUND",
        title: "Not Found",
        detail: "Time-upgrade notification not found",
      };
    }
    if (auth.notification.status === "SENT" || auth.notification.status === "CANCELLED") {
      return {
        ok: false,
        status: 409,
        code: "FOLLOW_UP_NOT_REQUIRED",
        title: "Conflict",
        detail: "This notification does not require manual follow-up",
      };
    }

    const existingMeta = parseNotificationDeliveryMeta(auth.notification.payload);
    const updatedPayload = mergeNotificationDeliveryMeta(auth.notification.payload, {
      ...existingMeta,
      manualFollowUp: {
        resolvedAt: now.toISOString(),
        resolvedBy: input.actorId ?? null,
        note: input.note ?? null,
      },
    });

    const updatedNotif = await tx.reservationTimeUpgradeNotification.update({
      where: { id: auth.notification.id },
      data: { payload: updatedPayload },
      select: {
        status: true,
        attempts: true,
        lastError: true,
        sentAt: true,
        updatedAt: true,
        payload: true,
      },
    });

    const origTableIds = await loadOriginalTableIds(
      input.venueId,
      auth.status === "CONSUMED" ? [auth.reservationId] : []
    );

    return {
      ok: true,
      change: deriveChangeSummary(
        { ...auth, notification: updatedNotif },
        origTableIds.get(auth.reservationId) ?? null
      ),
    };
  });
}

export const venueTimeUpgradeService = {
  getSettings,
  setMode,
  listChanges,
  defaultWindow,
  getReport,
  getManagedSummary,
  acknowledgeFollowUp,
};
