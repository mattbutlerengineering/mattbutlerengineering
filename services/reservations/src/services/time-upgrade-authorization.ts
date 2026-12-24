import { addDays, serviceDayInstant, localDateTimeOf } from "@mbe/availability";
import {
  toDateString,
  type CreateTimeUpgradeAuthorizationRequest,
  type ReservationTimeUpgradeAuthorization,
  type ReservationTimeUpgradeExpiredReason,
  type TimeUpgradeAuthorizationView,
  type TimeUpgradeEligibility,
  type TimeUpgradeMode,
  type TimeUpgradeNotificationChannel,
} from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { runWithVenueContext } from "./venue-context-store.js";

const MS_PER_MINUTE = 60_000;
const PROBE_MS = 14 * 60 * MS_PER_MINUTE;
const TIME_UPGRADE_CUTOFF_MS = 2 * 60 * MS_PER_MINUTE;

/**
 * Computes the server-side time-upgrade cutoff instant (`startTime - 2h`) using
 * UTC epoch arithmetic so DST clock shifts never alter the 2-hour window. When
 * a `targetStartTime` is provided, clamps the cutoff so it is never later than
 * that target slot instant.
 */
export function computeTimeUpgradeCutoff(
  startTime: Date | string,
  targetStartTime?: Date | string | null
): Date | null {
  const start = startTime instanceof Date ? startTime : new Date(startTime);
  if (Number.isNaN(start.getTime())) return null;
  let cutoffMs = start.getTime() - TIME_UPGRADE_CUTOFF_MS;
  if (targetStartTime !== undefined && targetStartTime !== null) {
    const target = targetStartTime instanceof Date ? targetStartTime : new Date(targetStartTime);
    if (!Number.isNaN(target.getTime()) && target.getTime() < cutoffMs) {
      cutoffMs = target.getTime();
    }
  }
  return new Date(cutoffMs);
}

/**
 * Derives guest notification channels without exposing contact details (such as
 * `guestPhone`) on the public manage lookup response.
 */
function deriveTimeUpgradeNotificationChannels(reservation: {
  guestEmail?: string | null;
  guestPhone?: string | null;
}): TimeUpgradeNotificationChannel[] {
  const channels: TimeUpgradeNotificationChannel[] = [];
  if (typeof reservation.guestEmail === "string" && reservation.guestEmail.trim().length > 0) {
    channels.push("email");
  }
  if (typeof reservation.guestPhone === "string" && reservation.guestPhone.trim().length > 0) {
    channels.push("sms");
  }
  return channels;
}

type ReservationEligibilityFields = {
  status: string;
  eventId: string | null;
  combinationId: string | null;
  preferredSectionId: string | null;
  seatingPreference: string | null;
  deposit: { id: string; status: string } | null;
  experience: unknown;
  table: {
    features?: readonly string[] | null;
    upgradeFeeCents?: number | null;
    minimumSpendCents?: number | null;
  } | null;
};

function checkReservationExclusions(
  reservation: ReservationEligibilityFields
): { ok: true } | { ok: false; code: string; detail: string } {
  // Exclude linked groups (Big Table events & combined multi-table reservations).
  if (reservation.eventId !== null || reservation.combinationId !== null) {
    return {
      ok: false,
      code: "EXCLUDED_LINKED_GROUP",
      detail: "Linked group and combined-table reservations are not eligible for time upgrades",
    };
  }

  // Exclude incompatible table requirements.
  const hasTableFeatures = (reservation.table?.features?.length ?? 0) > 0;
  const hasPricedTable =
    reservation.table?.upgradeFeeCents != null || reservation.table?.minimumSpendCents != null;
  const hasSeatingRequirement =
    reservation.preferredSectionId !== null ||
    (reservation.seatingPreference !== null && reservation.seatingPreference !== "no_preference");
  if (hasTableFeatures || hasPricedTable || hasSeatingRequirement) {
    return {
      ok: false,
      code: "EXCLUDED_TABLE_REQUIREMENT",
      detail:
        "Reservations with specific table or section requirements are not eligible for time upgrades",
    };
  }

  // Exclude deposits and experiences unless explicitly supported.
  if (reservation.deposit !== null) {
    return {
      ok: false,
      code: "EXCLUDED_DEPOSIT",
      detail: "Reservations with deposits are not eligible for time upgrades",
    };
  }

  if (reservation.experience !== null) {
    return {
      ok: false,
      code: "EXCLUDED_EXPERIENCE",
      detail: "Reservations with experiences are not eligible for time upgrades",
    };
  }

  return { ok: true };
}

/**
 * Pure eligibility evaluation shared between `GET /public/v1/reservations/manage`
 * and `POST /public/v1/reservations/manage/time-upgrade` (#13625). Never reveals
 * whether a non-ACTIVE venue is in `DISABLED` vs `OBSERVATION` mode.
 */
export function computeTimeUpgradeEligibility(input: {
  venueTimeUpgradeMode?: TimeUpgradeMode | null;
  reservation: ReservationEligibilityFields & {
    startTime: Date | string;
    guestEmail?: string | null;
    guestPhone?: string | null;
  };
  targetStartTime?: Date | string | null;
  now?: Date;
}): TimeUpgradeEligibility {
  const now = input.now ?? new Date();
  const notificationChannels = deriveTimeUpgradeNotificationChannels(input.reservation);
  const cutoffDate = computeTimeUpgradeCutoff(input.reservation.startTime, input.targetStartTime);
  const cutoffAt = cutoffDate ? cutoffDate.toISOString() : undefined;
  const base = {
    ...(cutoffAt !== undefined ? { cutoffAt } : {}),
    notificationChannels,
  };

  if (input.venueTimeUpgradeMode !== "ACTIVE") {
    return { eligible: false, reason: "TIME_UPGRADES_DISABLED", ...base };
  }

  if (input.reservation.status === "CANCELLED") {
    return { eligible: false, reason: "RESERVATION_CANCELLED", ...base };
  }
  if (input.reservation.status === "COMPLETED") {
    return { eligible: false, reason: "RESERVATION_COMPLETED", ...base };
  }
  if (input.reservation.status === "NO_SHOW") {
    return { eligible: false, reason: "RESERVATION_NO_SHOW", ...base };
  }
  if (input.reservation.status !== "CONFIRMED") {
    return { eligible: false, reason: "RESERVATION_NOT_CONFIRMED", ...base };
  }

  if (cutoffDate !== null && now.getTime() >= cutoffDate.getTime()) {
    return { eligible: false, reason: "CUTOFF_PASSED", ...base };
  }

  const exclusions = checkReservationExclusions(input.reservation);
  if (!exclusions.ok) {
    return { eligible: false, reason: exclusions.code, ...base };
  }

  return { eligible: true, ...base };
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

function formatClock(minute: number): string {
  return `${pad2(Math.floor(minute / 60))}:${pad2(minute % 60)}`;
}

function parseClock(hhmm: string): number {
  const hour = Number(hhmm.slice(0, 2));
  const minute = Number(hhmm.slice(3, 5));
  return hour * 60 + minute;
}

function isPrismaUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

function offsetMinutesAt(instantMs: number, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(instantMs))
      .map((p) => [p.type, p.value])
  );
  const wallMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute)
  );
  return Math.round(
    (wallMs - Math.floor(instantMs / MS_PER_MINUTE) * MS_PER_MINUTE) / MS_PER_MINUTE
  );
}

/**
 * Returns every valid UTC instant corresponding to `(serviceDate, minute)` in `tz`:
 * - 0 entries: nonexistent wall time (spring-forward gap)
 * - 1 entry: ordinary unambiguous wall time
 * - 2 entries: ambiguous wall time (fall-back repeat), sorted ascending
 */
function candidateInstantsForLocalTime(serviceDate: string, minute: number, tz: string): Date[] {
  const base = serviceDayInstant(serviceDate, minute, tz);
  if (!base) return [];

  if (tz === "UTC" || tz === "Etc/UTC") return [base];

  const [y, m, d] = serviceDate.split("-").map(Number);
  const wallMs = Date.UTC(y!, m! - 1, d) + minute * MS_PER_MINUTE;
  const beforeOffset = offsetMinutesAt(wallMs - PROBE_MS, tz);
  const afterOffset = offsetMinutesAt(wallMs + PROBE_MS, tz);

  const unique = new Map<number, Date>();
  for (const offsetMin of [beforeOffset, afterOffset]) {
    const candidateMs = wallMs - offsetMin * MS_PER_MINUTE;
    if (offsetMinutesAt(candidateMs, tz) === offsetMin) {
      unique.set(candidateMs, new Date(candidateMs));
    }
  }
  return [...unique.values()].sort((a, b) => a.getTime() - b.getTime());
}

export type LocalTimeResolution =
  | { ok: true; targetStartTime: Date; targetLocalTime: string }
  | {
      ok: false;
      code:
        "NONEXISTENT_LOCAL_TIME" | "AMBIGUOUS_LOCAL_TIME" | "LOCAL_TIME_MISMATCH" | "TERM_MISMATCH";
      detail: string;
    };

/**
 * Deterministic DST-safe resolution between venue-local `(serviceDate, targetLocalTime)`
 * and an exact UTC `targetStartTime` instant.
 *
 * Follows ADR-029: a venue service day can run past local midnight, so when
 * `targetStartTime` is provided its venue-local civil date may be either
 * `serviceDate` or `addDays(serviceDate, 1)`. DST gap/repeat checks run against
 * that resolved civil date.
 *
 * - Spring-forward gap (nonexistent local time): rejected (`NONEXISTENT_LOCAL_TIME`).
 * - Fall-back overlap (ambiguous local time): rejected unless the caller explicitly
 *   disambiguates with an exact UTC `targetStartTime` matching one of the two valid occurrences.
 * - Target outside `{serviceDate, serviceDate + 1d}` or mismatched `targetLocalTime` /
 *   `targetStartTime`: rejected.
 */
export function resolveVenueTargetTime(input: {
  serviceDate: string;
  targetLocalTime?: string;
  targetStartTime?: string;
  ianaTimezone: string;
}): LocalTimeResolution {
  const { serviceDate, targetLocalTime, targetStartTime, ianaTimezone } = input;
  const nextCivilDate = addDays(serviceDate, 1);

  if (targetLocalTime !== undefined) {
    const minute = parseClock(targetLocalTime);

    if (targetStartTime === undefined) {
      const candidates = candidateInstantsForLocalTime(serviceDate, minute, ianaTimezone);
      if (candidates.length === 0) {
        return {
          ok: false,
          code: "NONEXISTENT_LOCAL_TIME",
          detail: `Local time ${serviceDate} ${targetLocalTime} does not exist in ${ianaTimezone}`,
        };
      }
      if (candidates.length > 1) {
        return {
          ok: false,
          code: "AMBIGUOUS_LOCAL_TIME",
          detail: `Local time ${serviceDate} ${targetLocalTime} is ambiguous in ${ianaTimezone}; specify the exact UTC targetStartTime`,
        };
      }
      return { ok: true, targetStartTime: candidates[0]!, targetLocalTime };
    }

    const parsed = new Date(targetStartTime);
    if (Number.isNaN(parsed.getTime())) {
      return {
        ok: false,
        code: "LOCAL_TIME_MISMATCH",
        detail: "Invalid targetStartTime instant",
      };
    }

    const local = localDateTimeOf(parsed, ianaTimezone);
    if (local.date !== serviceDate && local.date !== nextCivilDate) {
      return {
        ok: false,
        code: "TERM_MISMATCH",
        detail: `Target time falls on ${local.date} in ${ianaTimezone}, outside serviceDate ${serviceDate}`,
      };
    }

    const candidates = candidateInstantsForLocalTime(local.date, minute, ianaTimezone);
    if (candidates.length === 0) {
      return {
        ok: false,
        code: "NONEXISTENT_LOCAL_TIME",
        detail: `Local time ${local.date} ${targetLocalTime} does not exist in ${ianaTimezone}`,
      };
    }
    const matched = candidates.find((c) => c.getTime() === parsed.getTime());
    if (!matched) {
      return {
        ok: false,
        code: "LOCAL_TIME_MISMATCH",
        detail: `targetStartTime ${parsed.toISOString()} does not match ${local.date} ${targetLocalTime} in ${ianaTimezone}`,
      };
    }
    return { ok: true, targetStartTime: matched, targetLocalTime };
  }

  if (targetStartTime === undefined) {
    return {
      ok: false,
      code: "TERM_MISMATCH",
      detail: "Either targetStartTime or targetLocalTime must be provided",
    };
  }

  const parsed = new Date(targetStartTime);
  if (Number.isNaN(parsed.getTime())) {
    return {
      ok: false,
      code: "LOCAL_TIME_MISMATCH",
      detail: "Invalid targetStartTime instant",
    };
  }
  const local = localDateTimeOf(parsed, ianaTimezone);
  if (local.date !== serviceDate && local.date !== nextCivilDate) {
    return {
      ok: false,
      code: "TERM_MISMATCH",
      detail: `Target time falls on ${local.date} in ${ianaTimezone}, outside serviceDate ${serviceDate}`,
    };
  }
  return {
    ok: true,
    targetStartTime: parsed,
    targetLocalTime: formatClock(local.minute),
  };
}

type AuthorizationRow = {
  id: string;
  venueId: string;
  reservationId: string;
  status: "ACTIVE" | "WITHDRAWN" | "EXPIRED" | "CONSUMED";
  explicitOptIn: boolean;
  serviceDate: string;
  originalStartTime: Date;
  originalEndTime: Date;
  targetStartTime: Date;
  targetEndTime: Date;
  targetLocalTime: string;
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  version: number;
  authorizedAt: Date;
  expiresAt: Date;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  expiredAt: Date | null;
  expiredReason: string | null;
  consumedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function serialize(row: AuthorizationRow): ReservationTimeUpgradeAuthorization {
  return {
    id: row.id,
    venueId: row.venueId,
    reservationId: row.reservationId,
    status: row.status,
    explicitOptIn: true,
    serviceDate: row.serviceDate,
    originalStartTime: row.originalStartTime.toISOString(),
    originalEndTime: row.originalEndTime.toISOString(),
    targetStartTime: row.targetStartTime.toISOString(),
    targetEndTime: row.targetEndTime.toISOString(),
    targetLocalTime: row.targetLocalTime,
    ianaTimezone: row.ianaTimezone,
    partySize: row.partySize,
    durationMinutes: row.durationMinutes,
    version: row.version,
    authorizedAt: row.authorizedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    withdrawnAt: row.withdrawnAt ? row.withdrawnAt.toISOString() : null,
    withdrawalReason: row.withdrawalReason,
    expiredAt: row.expiredAt ? row.expiredAt.toISOString() : null,
    expiredReason: row.expiredReason,
    consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface TimeUpgradeFailure {
  ok: false;
  status: 403 | 404 | 409 | 422;
  code: string;
  title: string;
  detail: string;
}

const fail = <S extends TimeUpgradeFailure["status"]>(
  status: S,
  code: string,
  title: string,
  detail: string
): TimeUpgradeFailure & { status: S } => ({ ok: false, status, code, title, detail });

export type CreateTimeUpgradeResult =
  { ok: true; authorization: ReservationTimeUpgradeAuthorization } | TimeUpgradeFailure;

export interface CreateTimeUpgradeInput extends CreateTimeUpgradeAuthorizationRequest {
  venueId: string;
  reservationId: string;
  /** Optional venueId supplied by the caller body, verified against the scoped venue. */
  requestedVenueId?: string;
  now?: Date;
}

export async function createTimeUpgradeAuthorization(
  input: CreateTimeUpgradeInput
): Promise<CreateTimeUpgradeResult> {
  const now = input.now ?? new Date();

  if (input.explicitOptIn !== true) {
    return fail(
      422,
      "EXPLICIT_OPT_IN_REQUIRED",
      "Explicit Opt-In Required",
      "Explicit opt-in is required to authorize a reservation time change"
    );
  }

  if (input.requestedVenueId && input.requestedVenueId !== input.venueId) {
    return fail(403, "VENUE_MISMATCH", "Forbidden", "Venue does not match this reservation");
  }

  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    // Share-lock the reservation row before reading eligibility so concurrent
    // cancellations, edits, seatings, or moves (which UPDATE the reservation
    // and then expire ACTIVE authorizations) serialize with this insert and
    // cannot leave an ACTIVE authorization on a mutated reservation.
    await tx.$executeRaw`
      SELECT 1 FROM "reservations"
      WHERE id = ${input.reservationId} AND venue_id = ${input.venueId}
      FOR SHARE
    `;

    const reservation = await tx.reservation.findFirst({
      where: { id: input.reservationId, venueId: input.venueId },
      select: {
        id: true,
        venueId: true,
        status: true,
        date: true,
        startTime: true,
        endTime: true,
        partySize: true,
        experience: true,
        combinationId: true,
        eventId: true,
        preferredSectionId: true,
        seatingPreference: true,
        deposit: { select: { id: true, status: true } },
        table: {
          select: {
            id: true,
            features: true,
            upgradeFeeCents: true,
            minimumSpendCents: true,
          },
        },
        venue: { select: { id: true, ianaTimezone: true, timeUpgradeMode: true } },
      },
    });

    if (!reservation || !reservation.venue) {
      return fail(404, "RESERVATION_NOT_FOUND", "Reservation Not Found", "Reservation not found");
    }

    if (reservation.venue.timeUpgradeMode !== "ACTIVE") {
      return fail(
        409,
        "TIME_UPGRADES_DISABLED",
        "Time Upgrades Unavailable",
        "Time upgrades are not currently enabled for this venue"
      );
    }

    if (reservation.status !== "CONFIRMED") {
      return fail(
        409,
        "RESERVATION_NOT_CONFIRMED",
        "Not Eligible",
        "Only confirmed reservations can authorize a time change"
      );
    }

    const exclusions = checkReservationExclusions(reservation);
    if (!exclusions.ok) {
      return fail(422, exclusions.code, "Not Eligible", exclusions.detail);
    }

    const ianaTimezone = reservation.venue.ianaTimezone;
    const originalStart = reservation.startTime;
    const originalEnd = reservation.endTime;
    const actualDurationMinutes = Math.round(
      (originalEnd.getTime() - originalStart.getTime()) / MS_PER_MINUTE
    );
    // ADR-029: a reservation's stored `date` is its authoritative service day,
    // which differs from localDateTimeOf(startTime, tz).date for past-midnight seatings.
    const actualServiceDate = toDateString(reservation.date);

    const requestedOriginalStart = new Date(input.originalStartTime);
    if (requestedOriginalStart.getTime() !== originalStart.getTime()) {
      return fail(
        409,
        "RESERVATION_CHANGED",
        "Reservation Changed",
        "The reservation start time has changed; reload and confirm the new time"
      );
    }

    if (input.partySize !== reservation.partySize) {
      return fail(
        422,
        "TERM_MISMATCH",
        "Terms Changed",
        "Party size must match the confirmed reservation"
      );
    }

    if (input.durationMinutes !== actualDurationMinutes) {
      return fail(
        422,
        "TERM_MISMATCH",
        "Terms Changed",
        "Duration must match the confirmed reservation"
      );
    }

    if (input.serviceDate !== actualServiceDate) {
      return fail(
        422,
        "TERM_MISMATCH",
        "Terms Changed",
        `Service date must match the reservation's venue-local date (${actualServiceDate})`
      );
    }

    const resolvedTarget = resolveVenueTargetTime({
      serviceDate: input.serviceDate,
      targetLocalTime: input.targetLocalTime,
      targetStartTime: input.targetStartTime,
      ianaTimezone,
    });
    if (!resolvedTarget.ok) {
      return fail(422, resolvedTarget.code, "Invalid Target Time", resolvedTarget.detail);
    }

    const targetStart = resolvedTarget.targetStartTime;
    if (targetStart.getTime() === originalStart.getTime()) {
      return fail(
        422,
        "TARGET_EQUALS_ORIGINAL",
        "Invalid Target Time",
        "Target time must differ from the original reservation time"
      );
    }
    if (targetStart.getTime() <= now.getTime()) {
      return fail(
        422,
        "TARGET_IN_PAST",
        "Invalid Target Time",
        "Target time must be in the future"
      );
    }

    const targetEnd = input.targetEndTime
      ? new Date(input.targetEndTime)
      : new Date(targetStart.getTime() + actualDurationMinutes * MS_PER_MINUTE);
    if (targetEnd.getTime() - targetStart.getTime() !== actualDurationMinutes * MS_PER_MINUTE) {
      return fail(
        422,
        "TERM_MISMATCH",
        "Terms Changed",
        "Target duration must match the confirmed reservation duration"
      );
    }

    const expiresAt = new Date(input.expiresAt);
    if (
      Number.isNaN(expiresAt.getTime()) ||
      expiresAt.getTime() <= now.getTime() ||
      expiresAt.getTime() >= originalStart.getTime() ||
      expiresAt.getTime() >= targetStart.getTime()
    ) {
      return fail(
        422,
        "INVALID_EXPIRY",
        "Invalid Expiry",
        "Expiry must be in the future and strictly before both the original time and target time"
      );
    }

    const existingActive = await tx.reservationTimeUpgradeAuthorization.findFirst({
      where: {
        venueId: input.venueId,
        reservationId: input.reservationId,
        status: "ACTIVE",
      },
    });
    if (existingActive) {
      return fail(
        409,
        "TIME_UPGRADE_ALREADY_ACTIVE",
        "Authorization Already Active",
        "Revoke the existing active authorization before creating a new one"
      );
    }

    try {
      const created = await tx.reservationTimeUpgradeAuthorization.create({
        data: {
          venueId: input.venueId,
          reservationId: input.reservationId,
          status: "ACTIVE",
          explicitOptIn: true,
          serviceDate: input.serviceDate,
          originalStartTime: originalStart,
          originalEndTime: originalEnd,
          targetStartTime: targetStart,
          targetEndTime: targetEnd,
          targetLocalTime: resolvedTarget.targetLocalTime,
          ianaTimezone,
          partySize: reservation.partySize,
          durationMinutes: actualDurationMinutes,
          authorizedAt: now,
          expiresAt,
        },
      });
      return { ok: true, authorization: serialize(created) };
    } catch (err: unknown) {
      if (isPrismaUniqueViolation(err)) {
        return fail(
          409,
          "TIME_UPGRADE_ALREADY_ACTIVE",
          "Authorization Already Active",
          "Revoke the existing active authorization before creating a new one"
        );
      }
      throw err;
    }
  });
}

export async function getTimeUpgradeEligibility(input: {
  venueId: string;
  reservationId: string;
  targetStartTime?: Date | string | null;
  now?: Date;
}): Promise<TimeUpgradeEligibility> {
  return runWithVenueContext(input.venueId, async () => {
    const reservation = await prisma.reservation.findFirst({
      where: { id: input.reservationId, venueId: input.venueId },
      select: {
        status: true,
        startTime: true,
        guestEmail: true,
        guestPhone: true,
        experience: true,
        combinationId: true,
        eventId: true,
        preferredSectionId: true,
        seatingPreference: true,
        deposit: { select: { id: true, status: true } },
        table: {
          select: {
            features: true,
            upgradeFeeCents: true,
            minimumSpendCents: true,
          },
        },
        venue: { select: { timeUpgradeMode: true } },
      },
    });

    if (!reservation || !reservation.venue) {
      return {
        eligible: false,
        reason: "RESERVATION_NOT_FOUND",
        notificationChannels: [],
      };
    }

    return computeTimeUpgradeEligibility({
      venueTimeUpgradeMode: reservation.venue.timeUpgradeMode,
      reservation,
      targetStartTime: input.targetStartTime,
      now: input.now,
    });
  });
}

export async function getTimeUpgradeAuthorizations(input: {
  venueId: string;
  reservationId: string;
}): Promise<TimeUpgradeAuthorizationView> {
  return runWithVenueContext(input.venueId, async () => {
    const rows = await prisma.reservationTimeUpgradeAuthorization.findMany({
      where: {
        venueId: input.venueId,
        reservationId: input.reservationId,
      },
      orderBy: [{ authorizedAt: "desc" }, { id: "desc" }],
    });
    const history = rows.map(serialize);
    const active = history.find((r) => r.status === "ACTIVE") ?? null;
    return { active, history };
  });
}

export type RevokeTimeUpgradeResult =
  | {
      ok: true;
      authorization: ReservationTimeUpgradeAuthorization;
      alreadyWithdrawn: boolean;
    }
  | (TimeUpgradeFailure & { status: 404 | 409 });

export async function revokeTimeUpgradeAuthorization(input: {
  venueId: string;
  reservationId: string;
  authorizationId: string;
  reason?: string;
  expectedVersion?: number;
  now?: Date;
}): Promise<RevokeTimeUpgradeResult> {
  const now = input.now ?? new Date();

  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    const { count } = await tx.reservationTimeUpgradeAuthorization.updateMany({
      where: {
        id: input.authorizationId,
        venueId: input.venueId,
        reservationId: input.reservationId,
        status: "ACTIVE",
        ...(input.expectedVersion !== undefined ? { version: input.expectedVersion } : {}),
      },
      data: {
        status: "WITHDRAWN",
        withdrawnAt: now,
        withdrawalReason: input.reason ?? null,
        version: { increment: 1 },
      },
    });

    const current = await tx.reservationTimeUpgradeAuthorization.findFirst({
      where: {
        id: input.authorizationId,
        venueId: input.venueId,
        reservationId: input.reservationId,
      },
    });
    if (!current) {
      return fail(404, "TIME_UPGRADE_NOT_FOUND", "Not Found", "Authorization not found");
    }

    if (count > 0) {
      return { ok: true, authorization: serialize(current), alreadyWithdrawn: false };
    }

    if (input.expectedVersion !== undefined && current.version !== input.expectedVersion) {
      return fail(
        409,
        "TIME_UPGRADE_VERSION_CONFLICT",
        "Conflict",
        "Authorization changed concurrently; reload and retry"
      );
    }

    if (current.status === "WITHDRAWN") {
      return { ok: true, authorization: serialize(current), alreadyWithdrawn: true };
    }
    if (current.status === "CONSUMED") {
      return fail(
        409,
        "TIME_UPGRADE_ALREADY_CONSUMED",
        "Already Used",
        "This authorization has already been consumed"
      );
    }
    return fail(
      409,
      "TIME_UPGRADE_ALREADY_EXPIRED",
      "Expired",
      "This authorization has already expired"
    );
  });
}

export type ConsumeTimeUpgradeResult =
  | {
      ok: true;
      authorization: ReservationTimeUpgradeAuthorization;
      alreadyConsumed: boolean;
    }
  | TimeUpgradeFailure;

/**
 * Atomically consumes an ACTIVE authorization once (`ACTIVE -> CONSUMED`).
 * Revocation before commit wins (`WITHDRAWN` fails closed), past-cutoff rows
 * transition to `EXPIRED`, and retries after a winning consume replay safely.
 */
export async function consumeTimeUpgradeAuthorization(input: {
  venueId: string;
  reservationId: string;
  authorizationId: string;
  expectedVersion?: number;
  now?: Date;
}): Promise<ConsumeTimeUpgradeResult> {
  const now = input.now ?? new Date();

  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    const { count } = await tx.reservationTimeUpgradeAuthorization.updateMany({
      where: {
        id: input.authorizationId,
        venueId: input.venueId,
        reservationId: input.reservationId,
        status: "ACTIVE",
        expiresAt: { gt: now },
        ...(input.expectedVersion !== undefined ? { version: input.expectedVersion } : {}),
      },
      data: {
        status: "CONSUMED",
        consumedAt: now,
        version: { increment: 1 },
      },
    });

    const current = await tx.reservationTimeUpgradeAuthorization.findFirst({
      where: {
        id: input.authorizationId,
        venueId: input.venueId,
        reservationId: input.reservationId,
      },
    });
    if (!current) {
      return fail(404, "TIME_UPGRADE_NOT_FOUND", "Not Found", "Authorization not found");
    }

    if (count > 0) {
      return { ok: true, authorization: serialize(current), alreadyConsumed: false };
    }

    if (current.status === "CONSUMED") {
      return { ok: true, authorization: serialize(current), alreadyConsumed: true };
    }
    if (current.status === "WITHDRAWN") {
      return fail(
        409,
        "TIME_UPGRADE_WITHDRAWN",
        "Authorization Withdrawn",
        "This authorization was withdrawn before the change committed"
      );
    }
    if (current.status === "ACTIVE" && current.expiresAt.getTime() <= now.getTime()) {
      await tx.reservationTimeUpgradeAuthorization.updateMany({
        where: { id: current.id, venueId: input.venueId, status: "ACTIVE" },
        data: {
          status: "EXPIRED",
          expiredAt: now,
          expiredReason: "cutoff",
          version: { increment: 1 },
        },
      });
      return fail(
        409,
        "TIME_UPGRADE_EXPIRED",
        "Authorization Expired",
        "This authorization has passed its cutoff time"
      );
    }
    if (current.status === "EXPIRED") {
      return fail(
        409,
        "TIME_UPGRADE_EXPIRED",
        "Authorization Expired",
        "This authorization has already expired"
      );
    }
    return fail(
      409,
      "TIME_UPGRADE_VERSION_CONFLICT",
      "Conflict",
      "Authorization changed concurrently; reload and retry"
    );
  });
}

/**
 * Expires any ACTIVE time-upgrade authorization on a reservation inside an
 * existing venue-scoped transaction (cancellation, manual edit, seating,
 * completion, no-show).
 */
export async function expireActiveTimeUpgradeAuthorizations(
  tx: Pick<Prisma.TransactionClient, "reservationTimeUpgradeAuthorization">,
  input: {
    venueId: string | null;
    reservationId: string;
    reason: ReservationTimeUpgradeExpiredReason;
    now?: Date;
  }
): Promise<number> {
  if (!input.venueId) return 0;

  const now = input.now ?? new Date();
  const { count } = await tx.reservationTimeUpgradeAuthorization.updateMany({
    where: {
      venueId: input.venueId,
      reservationId: input.reservationId,
      status: "ACTIVE",
    },
    data: {
      status: "EXPIRED",
      expiredAt: now,
      expiredReason: input.reason,
      version: { increment: 1 },
    },
  });
  return count;
}
