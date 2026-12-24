/**
 * Opening-match and atomic-move engine for reservation time upgrades (#13121, part of #13115).
 *
 * Guarantees:
 * - Venue-level pilot switch (`venues.time_upgrade_mode`) defaults to `DISABLED` (completely inert).
 * - `OBSERVATION` mode evaluates openings read-only without mutating reservations, consuming
 *   authorizations, emitting reservation events, or writing notification intents.
 * - `ACTIVE` mode chooses at most one eligible party deterministically:
 *     1. Earlier `authorizedAt` (ascending, FIFO fairness)
 *     2. Tighter party-size fit `(targetTableMaxCovers - partySize)` (ascending)
 *     3. Lexicographic `authorizationId` (ascending, never Guest PII)
 * - Every move runs through `bookSlot` under the venue share lock and per-table advisory lock,
 *   re-verifying venue mode, emergency close, timezone, duplicate event, stale opening,
 *   authorization status/version/cutoff, reservation identity/version/terms, deposit absence,
 *   original & target table requirements, venue settings, duration, holds, pacing, buffers,
 *   closures, capacity, and booking window — with no `override`, no `movingFrom`, and no
 *   `ignoreBuffer`.
 * - Move, `reservation_events` row, authorization consumption (`ACTIVE -> CONSUMED`),
 *   durable notification intent (`reservation_time_upgrade_notifications`), and opening event
 *   idempotency record (`reservation_time_upgrade_opening_events`) commit in ONE transaction or
 *   roll back completely. The old slot is released only on commit.
 * - No recursive upgrades in this pilot: upgrade moves never re-trigger opening evaluation,
 *   and an `AsyncLocalStorage` re-entrancy guard blocks nested evaluation in the same frame.
 *
 * Review of `move-to-hold.ts`:
 * - `moveReservationToHold` requires a Guest `holdId` + `sessionId`, omits reservation status/
 *   version CAS (`where: { id }`), does not recheck `timeUpgradeMode` / authorization / deposit /
 *   table requirements, and does not commit consent consumption + notification intent + opening
 *   event idempotency together. Therefore automated upgrades call `bookSlot` directly rather
 *   than wrapping `moveReservationToHold`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  addDays,
  localDateTimeOf,
  runPipeline,
  runPipelineV2,
  type BookingSnapshot,
  type BookingSnapshotV2,
} from "@mbe/availability";
import { partyFitsTable, toDateString, type VenueSettings } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { bookSlot } from "./book-slot.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import {
  NOT_BOOKED_STATUSES,
  activeHoldWindow,
  bookingWindow,
  checkGuestModificationPolicy,
  estimateDuration,
  serviceDayConflictWindow,
} from "./slot-rules.js";
import { recordReservationEvent, toEventState } from "./reservation-events.js";
import { resolveVenueTargetTime } from "./time-upgrade-authorization.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { serviceLog } from "./service-log.js";

const MS_PER_MINUTE = 60_000;

export const TIME_UPGRADE_SYSTEM_ACTOR = { type: "system", id: "time-upgrade" } as const;
export const TIME_UPGRADE_NOTIFICATION_KIND = "time_upgraded" as const;

export type TimeUpgradeOpeningSource = "cancellation" | "move" | "hold_release" | "hold_expiry";

export type TimeUpgradeMode = "DISABLED" | "OBSERVATION" | "ACTIVE";

/** Original slot vacated when an automated time-upgrade move commits (#13626). */
export interface VacatedUpgradeSlot {
  readonly venueId: string;
  readonly date: string;
  readonly startTime: string;
  readonly tableId: string;
  readonly partySize: number;
}

export type TimeUpgradeVacatedHandler = (slot: VacatedUpgradeSlot) => Promise<unknown>;

export interface TimeUpgradeChannelAvailability {
  readonly emailEnabled: boolean;
  readonly smsEnabled: boolean;
}

let vacatedSlotHandler: TimeUpgradeVacatedHandler = async () => undefined;
let configuredChannels: TimeUpgradeChannelAvailability = { emailEnabled: true, smsEnabled: false };

/**
 * Configures which outbound notification channels can actually deliver
 * committed time-upgrade notices (#13123). Wired in `app.ts` from the live
 * email/SMS adapters so automated moves refuse before commit if no channel works.
 */
export function setTimeUpgradeChannelAvailability(next: TimeUpgradeChannelAvailability): void {
  configuredChannels = next;
}

/**
 * Registers the post-commit handler invoked whenever an automated time-upgrade move
 * vacates a reservation's original slot (#13626). Wired in `app.ts` so `SlotAlert`
 * backfill runs before legacy `TimeWaitlist` with no circular service import.
 */
export function setTimeUpgradeVacatedHandler(next: TimeUpgradeVacatedHandler): void {
  vacatedSlotHandler = next;
}

export interface TimeUpgradeOpeningEventInput {
  /** Stable idempotency key unique within the venue. */
  readonly eventKey: string;
  readonly venueId: string;
  readonly source: TimeUpgradeOpeningSource;
  /** Authoritative ADR-029 venue-local civil service date (YYYY-MM-DD). */
  readonly serviceDate: string;
  /** Exact UTC start instant of the newly opened slot. */
  readonly slotStartTime: Date;
  /** Exact UTC end instant of the newly opened slot, when known. */
  readonly slotEndTime?: Date | null;
  /** Specific table that opened, when known. */
  readonly tableId?: string | null;
  /** Source reservation ID for cancellation/move openings. */
  readonly sourceReservationId?: string | null;
  /** Source hold ID for hold_release/hold_expiry openings. */
  readonly sourceHoldId?: string | null;
  readonly occurredAt: Date;
  /** Set when an event originated from a time-upgrade move; always skipped (no recursion). */
  readonly originIsTimeUpgrade?: boolean;
  /** Optional post-commit callback for the vacated original slot (#13626). */
  readonly onVacatedSlot?: TimeUpgradeVacatedHandler;
  /** Optional channel availability override for deterministic tests (#13123). */
  readonly availableChannels?: TimeUpgradeChannelAvailability;
  /** Optional clock override for deterministic tests. */
  readonly now?: Date;
}

export type TimeUpgradeOpeningOutcome =
  | "disabled"
  | "skipped_recursion"
  | "duplicate"
  | "stale"
  | "paused"
  | "observed_match"
  | "observed_no_match"
  | "no_match"
  | "moved";

export interface TimeUpgradeMatchResult {
  readonly outcome: TimeUpgradeOpeningOutcome;
  readonly moved: boolean;
  readonly observed: boolean;
  readonly reason?: string;
  readonly matchedAuthorizationId?: string;
  readonly matchedReservationId?: string;
  readonly matchedNotificationId?: string;
  readonly targetTableId?: string;
}

export interface TimeUpgradeTableRecord {
  readonly id: string;
  readonly venueId: string | null;
  readonly isActive: boolean;
  readonly capacity: number;
  readonly minCovers: number;
  readonly maxCovers: number | null;
  readonly priority: number;
  readonly features: readonly string[];
  readonly upgradeFeeCents: number | null;
  readonly minimumSpendCents: number | null;
}

export interface TimeUpgradeReservationSnapshot {
  readonly id: string;
  readonly venueId: string | null;
  readonly status: string;
  readonly date: Date;
  readonly startTime: Date;
  readonly endTime: Date;
  readonly partySize: number;
  readonly tableId: string;
  readonly combinationId: string | null;
  readonly eventId: string | null;
  readonly experience: unknown;
  readonly preferredSectionId: string | null;
  readonly seatingPreference: string | null;
  readonly overrideReason: string | null;
  readonly overrideLimits: readonly string[];
  readonly memberWindow: boolean;
  readonly updatedAt: Date;
  readonly hasDeposit: boolean;
  readonly guestEmail?: string | null;
  readonly guestPhone?: string | null;
}

export interface TimeUpgradeAuthorizationSnapshot {
  readonly id: string;
  readonly venueId: string;
  readonly reservationId: string;
  readonly status: "ACTIVE" | "WITHDRAWN" | "EXPIRED" | "CONSUMED";
  readonly explicitOptIn: boolean;
  readonly serviceDate: string;
  readonly originalStartTime: Date;
  readonly originalEndTime: Date;
  readonly targetStartTime: Date;
  readonly targetEndTime: Date;
  readonly targetLocalTime: string;
  readonly ianaTimezone: string;
  readonly partySize: number;
  readonly durationMinutes: number;
  readonly version: number;
  readonly authorizedAt: Date;
  readonly expiresAt: Date;
}

export interface TimeUpgradeVenueSnapshot {
  readonly id: string;
  readonly timeUpgradeMode: TimeUpgradeMode;
  readonly hostEmergencyClose: boolean;
  readonly ianaTimezone: string;
  readonly settings: VenueSettings | null;
}

export interface UpgradeCandidate {
  readonly authorization: TimeUpgradeAuthorizationSnapshot;
  readonly reservation: TimeUpgradeReservationSnapshot;
  readonly originalTable: TimeUpgradeTableRecord;
  readonly targetTable: TimeUpgradeTableRecord;
}

export type CommitTermsRejection =
  | "venue_paused"
  | "venue_emergency_close"
  | "timezone_changed"
  | "auth_not_active"
  | "auth_opt_in_missing"
  | "auth_version_conflict"
  | "auth_expired"
  | "auth_mismatch"
  | "invalid_local_time"
  | "target_in_past"
  | "modification_cutoff"
  | "reservation_not_confirmed"
  | "reservation_version_conflict"
  | "reservation_terms_changed"
  | "excluded_deposit"
  | "excluded_experience"
  | "excluded_linked_group"
  | "excluded_table_requirement"
  | "excluded_override"
  | "target_table_ineligible"
  | "party_does_not_fit"
  | "duration_mismatch"
  | "duration_policy_exceeded"
  | "no_contact_method";

export type CommitTermsCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: CommitTermsRejection };

const recursionGuard = new AsyncLocalStorage<boolean>();

function isPrismaUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

function isOpeningEventUniqueViolation(err: unknown): boolean {
  if (!isPrismaUniqueViolation(err)) return false;
  const meta = (err as { meta?: Record<string, unknown> }).meta;
  if (!meta) return false;

  const target = meta.target;
  if (typeof target === "string") {
    return (
      target.includes("reservation_time_upgrade_opening_events") ||
      target.includes("event_key") ||
      target.includes("eventKey")
    );
  }
  if (Array.isArray(target)) {
    const fields = target.map((v) => String(v));
    return fields.includes("event_key") || fields.includes("eventKey");
  }

  // Prisma 7 driver-adapter errors may carry constraint details under meta.driverAdapterError.cause.
  const driverCause = (meta.driverAdapterError as { cause?: Record<string, unknown> } | undefined)
    ?.cause;
  const constraint = driverCause?.constraint as { fields?: unknown; index?: unknown } | undefined;
  if (typeof constraint?.index === "string") {
    return (
      constraint.index.includes("reservation_time_upgrade_opening_events") ||
      constraint.index.includes("event_key")
    );
  }
  if (Array.isArray(constraint?.fields)) {
    const fields = constraint.fields.map((v) => String(v));
    return fields.includes("event_key") || fields.includes("eventKey");
  }

  return false;
}

function tableHasIneligibleRequirements(table: TimeUpgradeTableRecord): boolean {
  return (
    table.features.length > 0 || table.upgradeFeeCents != null || table.minimumSpendCents != null
  );
}

/**
 * Deterministic tie-breaking across competing eligible upgrade candidates.
 * Independent of database scan order and free of Guest PII:
 *   1. Earlier `authorizedAt` (ascending — FIFO fairness)
 *   2. Tighter party-size fit `(targetTableMaxCovers - partySize)` (ascending)
 *   3. Lexicographic `authorization.id` (ascending)
 */
export function compareUpgradeCandidates(
  a: Pick<UpgradeCandidate, "authorization" | "targetTable">,
  b: Pick<UpgradeCandidate, "authorization" | "targetTable">
): number {
  const authDelta = a.authorization.authorizedAt.getTime() - b.authorization.authorizedAt.getTime();
  if (authDelta !== 0) return authDelta;

  const maxCoversA = a.targetTable.maxCovers ?? a.targetTable.capacity;
  const maxCoversB = b.targetTable.maxCovers ?? b.targetTable.capacity;
  const fitDelta =
    maxCoversA - a.authorization.partySize - (maxCoversB - b.authorization.partySize);
  if (fitDelta !== 0) return fitDelta;

  return a.authorization.id.localeCompare(b.authorization.id);
}

/**
 * Selects eligible target tables for an opening slot. Priced tables, featured tables,
 * inactive tables, and tables that do not fit the party are excluded.
 */
export function resolveCandidateTargetTables(
  tables: readonly TimeUpgradeTableRecord[],
  input: {
    venueId: string;
    partySize: number;
    openingTableId?: string | null;
  }
): TimeUpgradeTableRecord[] {
  const filtered = tables.filter((table) => {
    if (table.venueId !== input.venueId) return false;
    if (!table.isActive) return false;
    if (tableHasIneligibleRequirements(table)) return false;
    if (
      !partyFitsTable(
        { capacity: table.capacity, minCovers: table.minCovers, maxCovers: table.maxCovers },
        input.partySize
      )
    ) {
      return false;
    }
    if (input.openingTableId && table.id !== input.openingTableId) return false;
    return true;
  });

  return filtered.sort(
    (a, b) => b.priority - a.priority || a.capacity - b.capacity || a.id.localeCompare(b.id)
  );
}

/**
 * Single pure validator for every non-availability precondition checked in both
 * observation mode and inside the locked commit transaction.
 */
export function checkTimeUpgradeCommitTerms(input: {
  venue: TimeUpgradeVenueSnapshot;
  authorization: TimeUpgradeAuthorizationSnapshot;
  reservation: TimeUpgradeReservationSnapshot;
  originalTable: TimeUpgradeTableRecord | null;
  targetTable: TimeUpgradeTableRecord | null;
  expectedAuthVersion: number;
  expectedReservationUpdatedAt: Date;
  expectedReservationTableId: string;
  slotStartTime: Date;
  serviceDate: string;
  now: Date;
  requireActiveMode: boolean;
  availableChannels?: TimeUpgradeChannelAvailability;
}): CommitTermsCheck {
  const {
    venue,
    authorization: auth,
    reservation,
    originalTable,
    targetTable,
    expectedAuthVersion,
    expectedReservationUpdatedAt,
    expectedReservationTableId,
    slotStartTime,
    serviceDate,
    now,
    requireActiveMode,
    availableChannels,
  } = input;

  if (requireActiveMode && venue.timeUpgradeMode !== "ACTIVE") {
    return { ok: false, reason: "venue_paused" };
  }
  if (venue.hostEmergencyClose) {
    return { ok: false, reason: "venue_emergency_close" };
  }
  if (venue.ianaTimezone !== auth.ianaTimezone) {
    return { ok: false, reason: "timezone_changed" };
  }

  if (auth.status !== "ACTIVE") {
    return { ok: false, reason: "auth_not_active" };
  }
  if (auth.explicitOptIn !== true) {
    return { ok: false, reason: "auth_opt_in_missing" };
  }
  if (auth.version !== expectedAuthVersion) {
    return { ok: false, reason: "auth_version_conflict" };
  }
  if (auth.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "auth_expired" };
  }
  if (
    auth.venueId !== venue.id ||
    auth.reservationId !== reservation.id ||
    auth.serviceDate !== serviceDate ||
    auth.targetStartTime.getTime() !== slotStartTime.getTime()
  ) {
    return { ok: false, reason: "auth_mismatch" };
  }

  const localCheck = resolveVenueTargetTime({
    serviceDate: auth.serviceDate,
    targetLocalTime: auth.targetLocalTime,
    targetStartTime: auth.targetStartTime.toISOString(),
    ianaTimezone: venue.ianaTimezone,
  });
  if (!localCheck.ok) {
    return { ok: false, reason: "invalid_local_time" };
  }

  if (auth.targetStartTime.getTime() <= now.getTime()) {
    return { ok: false, reason: "target_in_past" };
  }

  if (reservation.status !== "CONFIRMED") {
    return { ok: false, reason: "reservation_not_confirmed" };
  }
  if (reservation.updatedAt.getTime() !== expectedReservationUpdatedAt.getTime()) {
    return { ok: false, reason: "reservation_version_conflict" };
  }

  if (reservation.hasDeposit) {
    return { ok: false, reason: "excluded_deposit" };
  }
  if (reservation.experience !== null && reservation.experience !== undefined) {
    return { ok: false, reason: "excluded_experience" };
  }
  if (reservation.eventId !== null || reservation.combinationId !== null) {
    return { ok: false, reason: "excluded_linked_group" };
  }
  if (
    reservation.preferredSectionId !== null ||
    (reservation.seatingPreference !== null && reservation.seatingPreference !== "no_preference")
  ) {
    return { ok: false, reason: "excluded_table_requirement" };
  }
  if (reservation.overrideReason !== null || reservation.overrideLimits.length > 0) {
    return { ok: false, reason: "excluded_override" };
  }

  const reservationServiceDate = toDateString(reservation.date);
  if (
    reservation.venueId !== venue.id ||
    reservationServiceDate !== auth.serviceDate ||
    reservation.startTime.getTime() !== auth.originalStartTime.getTime() ||
    reservation.endTime.getTime() !== auth.originalEndTime.getTime() ||
    reservation.partySize !== auth.partySize ||
    reservation.tableId !== expectedReservationTableId
  ) {
    return { ok: false, reason: "reservation_terms_changed" };
  }

  const originalDurationMs = auth.originalEndTime.getTime() - auth.originalStartTime.getTime();
  const targetDurationMs = auth.targetEndTime.getTime() - auth.targetStartTime.getTime();
  const expectedDurationMs = auth.durationMinutes * MS_PER_MINUTE;
  if (originalDurationMs !== expectedDurationMs || targetDurationMs !== expectedDurationMs) {
    return { ok: false, reason: "duration_mismatch" };
  }

  const policyViolation = checkGuestModificationPolicy(
    venue.settings,
    { startTime: reservation.startTime, partySize: reservation.partySize },
    { movesTime: true },
    now
  );
  if (policyViolation !== null) {
    return { ok: false, reason: "modification_cutoff" };
  }

  const requiredDuration = estimateDuration(auth.partySize, venue.settings);
  if (requiredDuration > auth.durationMinutes) {
    return { ok: false, reason: "duration_policy_exceeded" };
  }

  if (!originalTable || originalTable.venueId !== venue.id) {
    return { ok: false, reason: "reservation_terms_changed" };
  }
  if (tableHasIneligibleRequirements(originalTable)) {
    return { ok: false, reason: "excluded_table_requirement" };
  }

  if (
    !targetTable ||
    targetTable.venueId !== venue.id ||
    !targetTable.isActive ||
    tableHasIneligibleRequirements(targetTable)
  ) {
    return { ok: false, reason: "target_table_ineligible" };
  }
  if (
    !partyFitsTable(
      {
        capacity: targetTable.capacity,
        minCovers: targetTable.minCovers,
        maxCovers: targetTable.maxCovers,
      },
      auth.partySize
    )
  ) {
    return { ok: false, reason: "party_does_not_fit" };
  }

  if (availableChannels) {
    const hasEmail = availableChannels.emailEnabled && Boolean(reservation.guestEmail?.trim());
    const hasSms = availableChannels.smsEnabled && Boolean(reservation.guestPhone?.trim());
    if (!hasEmail && !hasSms) {
      return { ok: false, reason: "no_contact_method" };
    }
  }

  return { ok: true };
}

function asVenueSettings(raw: Prisma.JsonValue | null): VenueSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw;
}

function buildNotificationPayload(input: {
  reservation: TimeUpgradeReservationSnapshot;
  authorization: TimeUpgradeAuthorizationSnapshot;
  previousTableId: string;
  targetTableId: string;
}): Prisma.InputJsonObject {
  // Strictly non-PII scheduling snapshot; worker resolves current Guest contact prefs at send time.
  return {
    previousStartTime: input.reservation.startTime.toISOString(),
    previousEndTime: input.reservation.endTime.toISOString(),
    previousTableId: input.previousTableId,
    newStartTime: input.authorization.targetStartTime.toISOString(),
    newEndTime: input.authorization.targetEndTime.toISOString(),
    newTableId: input.targetTableId,
    serviceDate: input.authorization.serviceDate,
    targetLocalTime: input.authorization.targetLocalTime,
    ianaTimezone: input.authorization.ianaTimezone,
    partySize: input.authorization.partySize,
    durationMinutes: input.authorization.durationMinutes,
  };
}

async function checkOpeningStale(
  tx: Prisma.TransactionClient,
  input: TimeUpgradeOpeningEventInput,
  now: Date
): Promise<string | null> {
  if (input.slotStartTime.getTime() <= now.getTime()) {
    return "opening_in_past";
  }

  if ((input.source === "hold_release" || input.source === "hold_expiry") && input.sourceHoldId) {
    const liveHold = await tx.reservationHold.findFirst({
      where: {
        id: input.sourceHoldId,
        venueId: input.venueId,
        expiresAt: activeHoldWindow(now),
      },
      select: { id: true },
    });
    if (liveHold) return "source_hold_still_active";
  }

  if (input.source === "cancellation" && input.sourceReservationId) {
    const sourceReservation = await tx.reservation.findFirst({
      where: { id: input.sourceReservationId, venueId: input.venueId },
      select: { status: true },
    });
    if (
      sourceReservation &&
      !(NOT_BOOKED_STATUSES as readonly string[]).includes(sourceReservation.status)
    ) {
      return "source_reservation_still_booked";
    }
  }

  if (input.source === "move" && input.sourceReservationId && input.tableId) {
    const endTime = input.slotEndTime ?? new Date(input.slotStartTime.getTime() + MS_PER_MINUTE);
    const stillThere = await tx.reservation.findFirst({
      where: {
        id: input.sourceReservationId,
        venueId: input.venueId,
        tableId: input.tableId,
        date: serviceDayConflictWindow(new Date(input.serviceDate)),
        status: { notIn: [...NOT_BOOKED_STATUSES] },
        startTime: { lt: endTime },
        endTime: { gt: input.slotStartTime },
      },
      select: { id: true },
    });
    if (stillThere) return "source_reservation_still_occupying_slot";
  }

  return null;
}

async function recordOpeningEventIdempotent(
  tx: Pick<Prisma.TransactionClient, "reservationTimeUpgradeOpeningEvent">,
  input: TimeUpgradeOpeningEventInput,
  data: {
    mode: TimeUpgradeMode;
    outcome: "OBSERVED_MATCH" | "OBSERVED_NO_MATCH" | "NO_MATCH" | "STALE" | "SKIPPED_RECURSION";
    matchedAuthorizationId?: string;
    matchedReservationId?: string;
    reason?: string;
  }
): Promise<boolean> {
  try {
    await tx.reservationTimeUpgradeOpeningEvent.create({
      data: {
        venueId: input.venueId,
        eventKey: input.eventKey,
        source: input.source,
        serviceDate: input.serviceDate,
        slotStartTime: input.slotStartTime,
        slotEndTime: input.slotEndTime ?? null,
        tableId: input.tableId ?? null,
        sourceReservationId: input.sourceReservationId ?? null,
        sourceHoldId: input.sourceHoldId ?? null,
        mode: data.mode,
        outcome: data.outcome,
        matchedAuthorizationId: data.matchedAuthorizationId ?? null,
        matchedReservationId: data.matchedReservationId ?? null,
        reason: data.reason ?? null,
        occurredAt: input.occurredAt,
      },
    });
    return true;
  } catch (err: unknown) {
    if (isPrismaUniqueViolation(err)) return false;
    throw err;
  }
}

async function expirePastCutoffAuthorization(input: {
  venueId: string;
  authorizationId: string;
  now: Date;
}): Promise<void> {
  await inVenueTransaction(prisma, input.venueId, async (tx) => {
    await tx.reservationTimeUpgradeAuthorization.updateMany({
      where: {
        id: input.authorizationId,
        venueId: input.venueId,
        status: "ACTIVE",
        expiresAt: { lte: input.now },
      },
      data: {
        status: "EXPIRED",
        expiredAt: input.now,
        expiredReason: "cutoff",
        version: { increment: 1 },
      },
    });
  });
}

function withoutExcluded<S extends Pick<BookingSnapshot, "reservations" | "holds">>(
  snapshot: S,
  reservationId: string
): S {
  return {
    ...snapshot,
    reservations: snapshot.reservations.filter((r) => r.id !== reservationId),
  };
}

function readOnlyAvailabilityEligible(
  loaded: {
    snapshot: BookingSnapshot;
    snapshotV2?: BookingSnapshotV2;
    venueSettings: VenueSettings | null;
  },
  candidate: UpgradeCandidate,
  now: Date
): boolean {
  const { authorization: auth, reservation, targetTable } = candidate;
  const req = {
    start: auth.targetStartTime,
    end: auth.targetEndTime,
    partySize: auth.partySize,
    channel: "online" as const,
    tableId: targetTable.id,
  };
  if (loaded.snapshotV2) {
    const snapV2 = withoutExcluded(loaded.snapshotV2, reservation.id);
    const window = bookingWindow(loaded.venueSettings, now, snapV2.timezone, {
      member: reservation.memberWindow,
    });
    return (
      runPipelineV2(snapV2, req, now, {
        window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate },
      }).outcome === "available"
    );
  }
  const snap = withoutExcluded(loaded.snapshot, reservation.id);
  const window = bookingWindow(loaded.venueSettings, now, snap.timezone, {
    member: reservation.memberWindow,
  });
  return (
    runPipeline(snap, req, now, {
      window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate },
    }).outcome === "available"
  );
}

interface LockedReservationRow {
  id: string;
  venueId: string | null;
  status: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
  tableId: string;
  combinationId: string | null;
  eventId: string | null;
  experience: unknown;
  preferredSectionId: string | null;
  seatingPreference: string | null;
  overrideReason: string | null;
  overrideLimits: string[] | null;
  memberWindow: boolean;
  updatedAt: Date;
  guestEmail: string | null;
  guestPhone: string | null;
}

interface LockedAuthRow {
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
}

interface LockedTableRow {
  id: string;
  venueId: string | null;
  isActive: boolean;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  priority: number;
  features: string[] | null;
  upgradeFeeCents: number | null;
  minimumSpendCents: number | null;
}

function mapLockedTable(row: LockedTableRow | undefined): TimeUpgradeTableRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    venueId: row.venueId,
    isActive: row.isActive,
    capacity: row.capacity,
    minCovers: row.minCovers,
    maxCovers: row.maxCovers,
    priority: row.priority,
    features: row.features ?? [],
    upgradeFeeCents: row.upgradeFeeCents,
    minimumSpendCents: row.minimumSpendCents,
  };
}

/**
 * Evaluates a single newly opened slot against active time-upgrade authorizations
 * for that venue. Safe to call after cancellation, manual move, hold release, or
 * hold expiry commits; inert when the venue's pilot switch is `DISABLED`.
 */
export async function evaluateTimeUpgradeOpening(
  input: TimeUpgradeOpeningEventInput
): Promise<TimeUpgradeMatchResult> {
  // Hard recursion guard: upgrade moves never trigger chained upgrades.
  if (input.originIsTimeUpgrade || recursionGuard.getStore() === true) {
    return {
      outcome: "skipped_recursion",
      moved: false,
      observed: false,
      reason: "recursive_upgrade_blocked",
    };
  }

  return recursionGuard.run(true, () =>
    runWithVenueContext(input.venueId, () => evaluateOpeningInner(input))
  );
}

async function evaluateOpeningInner(
  input: TimeUpgradeOpeningEventInput
): Promise<TimeUpgradeMatchResult> {
  const now = input.now ?? new Date();

  // Step 1: fast pilot switch check. DISABLED is completely inert (zero auth reads, zero writes).
  const venueRow = await prisma.venue.findUnique({
    where: { id: input.venueId },
    select: {
      id: true,
      timeUpgradeMode: true,
      hostEmergencyClose: true,
      ianaTimezone: true,
      settings: true,
    },
  });
  if (!venueRow || venueRow.timeUpgradeMode === "DISABLED") {
    return { outcome: "disabled", moved: false, observed: false };
  }

  const venue: TimeUpgradeVenueSnapshot = {
    id: venueRow.id,
    timeUpgradeMode: venueRow.timeUpgradeMode,
    hostEmergencyClose: venueRow.hostEmergencyClose,
    ianaTimezone: venueRow.ianaTimezone,
    settings: asVenueSettings(venueRow.settings),
  };

  // Step 2: fast duplicate-event check before doing availability or candidate work.
  const existingEvent = await prisma.reservationTimeUpgradeOpeningEvent.findUnique({
    where: { venueId_eventKey: { venueId: input.venueId, eventKey: input.eventKey } },
    select: { id: true },
  });
  if (existingEvent) {
    return {
      outcome: "duplicate",
      moved: false,
      observed: false,
      reason: "duplicate_event_key",
    };
  }

  // Step 3: stale-opening check.
  const staleReason = await inVenueTransaction(prisma, input.venueId, (tx) =>
    checkOpeningStale(tx, input, now)
  );
  if (staleReason !== null) {
    const inserted = await inVenueTransaction(prisma, input.venueId, (tx) =>
      recordOpeningEventIdempotent(tx, input, {
        mode: venue.timeUpgradeMode,
        outcome: "STALE",
        reason: staleReason,
      })
    );
    return {
      outcome: inserted ? "stale" : "duplicate",
      moved: false,
      observed: false,
      reason: inserted ? staleReason : "duplicate_event_key",
    };
  }

  if (venue.hostEmergencyClose) {
    return {
      outcome: "paused",
      moved: false,
      observed: false,
      reason: "venue_emergency_close",
    };
  }

  // Step 4: load active authorizations targeting this exact instant and venue tables.
  const [authRows, tableRows] = await Promise.all([
    prisma.reservationTimeUpgradeAuthorization.findMany({
      where: {
        venueId: input.venueId,
        serviceDate: input.serviceDate,
        targetStartTime: input.slotStartTime,
        status: "ACTIVE",
      },
      include: {
        reservation: {
          select: {
            id: true,
            venueId: true,
            status: true,
            date: true,
            startTime: true,
            endTime: true,
            partySize: true,
            tableId: true,
            combinationId: true,
            eventId: true,
            experience: true,
            preferredSectionId: true,
            seatingPreference: true,
            overrideReason: true,
            overrideLimits: true,
            memberWindow: true,
            updatedAt: true,
            guestEmail: true,
            guestPhone: true,
            deposit: { select: { id: true } },
            table: {
              select: {
                id: true,
                venueId: true,
                isActive: true,
                capacity: true,
                minCovers: true,
                maxCovers: true,
                priority: true,
                features: true,
                upgradeFeeCents: true,
                minimumSpendCents: true,
              },
            },
          },
        },
      },
    }),
    prisma.table.findMany({
      where: { venueId: input.venueId, isActive: true },
      select: {
        id: true,
        venueId: true,
        isActive: true,
        capacity: true,
        minCovers: true,
        maxCovers: true,
        priority: true,
        features: true,
        upgradeFeeCents: true,
        minimumSpendCents: true,
      },
    }),
  ]);

  const candidates: UpgradeCandidate[] = [];
  for (const row of authRows) {
    const auth: TimeUpgradeAuthorizationSnapshot = {
      id: row.id,
      venueId: row.venueId,
      reservationId: row.reservationId,
      status: row.status,
      explicitOptIn: row.explicitOptIn,
      serviceDate: row.serviceDate,
      originalStartTime: row.originalStartTime,
      originalEndTime: row.originalEndTime,
      targetStartTime: row.targetStartTime,
      targetEndTime: row.targetEndTime,
      targetLocalTime: row.targetLocalTime,
      ianaTimezone: row.ianaTimezone,
      partySize: row.partySize,
      durationMinutes: row.durationMinutes,
      version: row.version,
      authorizedAt: row.authorizedAt,
      expiresAt: row.expiresAt,
    };

    const resRow = row.reservation;
    const reservation: TimeUpgradeReservationSnapshot = {
      id: resRow.id,
      venueId: resRow.venueId,
      status: resRow.status,
      date: resRow.date,
      startTime: resRow.startTime,
      endTime: resRow.endTime,
      partySize: resRow.partySize,
      tableId: resRow.tableId,
      combinationId: resRow.combinationId,
      eventId: resRow.eventId,
      experience: resRow.experience,
      preferredSectionId: resRow.preferredSectionId,
      seatingPreference: resRow.seatingPreference,
      overrideReason: resRow.overrideReason,
      overrideLimits: resRow.overrideLimits ?? [],
      memberWindow: resRow.memberWindow,
      updatedAt: resRow.updatedAt,
      hasDeposit: resRow.deposit !== null,
      guestEmail: resRow.guestEmail,
      guestPhone: resRow.guestPhone,
    };

    const targetTables = resolveCandidateTargetTables(tableRows, {
      venueId: input.venueId,
      partySize: auth.partySize,
      openingTableId: input.tableId,
    });
    const bestTarget = targetTables[0];
    if (!bestTarget) continue;

    candidates.push({
      authorization: auth,
      reservation,
      originalTable: {
        id: resRow.table.id,
        venueId: resRow.table.venueId,
        isActive: resRow.table.isActive,
        capacity: resRow.table.capacity,
        minCovers: resRow.table.minCovers,
        maxCovers: resRow.table.maxCovers,
        priority: resRow.table.priority,
        features: resRow.table.features ?? [],
        upgradeFeeCents: resRow.table.upgradeFeeCents,
        minimumSpendCents: resRow.table.minimumSpendCents,
      },
      targetTable: bestTarget,
    });
  }

  candidates.sort(compareUpgradeCandidates);

  const availableChannels = input.availableChannels ?? configuredChannels;

  // Step 5: OBSERVATION mode — strictly read-only evaluation (zero reservation/auth/notification writes).
  if (venue.timeUpgradeMode === "OBSERVATION") {
    const localDay = localDateTimeOf(input.slotStartTime, venue.ianaTimezone).date;
    const loaded =
      candidates.length > 0
        ? await loadAvailabilitySnapshot(input.venueId, addDays(localDay, -1), localDay, now)
        : null;

    let observedWinner: UpgradeCandidate | null = null;
    if (loaded) {
      for (const candidate of candidates) {
        const terms = checkTimeUpgradeCommitTerms({
          venue,
          authorization: candidate.authorization,
          reservation: candidate.reservation,
          originalTable: candidate.originalTable,
          targetTable: candidate.targetTable,
          expectedAuthVersion: candidate.authorization.version,
          expectedReservationUpdatedAt: candidate.reservation.updatedAt,
          expectedReservationTableId: candidate.reservation.tableId,
          slotStartTime: input.slotStartTime,
          serviceDate: input.serviceDate,
          now,
          requireActiveMode: false,
          availableChannels,
        });
        if (!terms.ok) continue;
        if (readOnlyAvailabilityEligible(loaded, candidate, now)) {
          observedWinner = candidate;
          break;
        }
      }
    }

    const inserted = await inVenueTransaction(prisma, input.venueId, (tx) =>
      recordOpeningEventIdempotent(tx, input, {
        mode: "OBSERVATION",
        outcome: observedWinner ? "OBSERVED_MATCH" : "OBSERVED_NO_MATCH",
        matchedAuthorizationId: observedWinner?.authorization.id,
        matchedReservationId: observedWinner?.reservation.id,
        reason: observedWinner ? undefined : "no_eligible_candidate",
      })
    );
    if (!inserted) {
      return {
        outcome: "duplicate",
        moved: false,
        observed: false,
        reason: "duplicate_event_key",
      };
    }

    return observedWinner
      ? {
          outcome: "observed_match",
          moved: false,
          observed: true,
          matchedAuthorizationId: observedWinner.authorization.id,
          matchedReservationId: observedWinner.reservation.id,
          targetTableId: observedWinner.targetTable.id,
        }
      : {
          outcome: "observed_no_match",
          moved: false,
          observed: true,
          reason: "no_eligible_candidate",
        };
  }

  // Step 6: ACTIVE mode — attempt atomic commit on sorted eligible candidates one at a time.
  type GuardAbort =
    | { kind: "paused"; reason: string }
    | { kind: "duplicate" }
    | { kind: "stale"; reason: string }
    | { kind: "candidate"; reason: string };

  for (const candidate of candidates) {
    const state: { abort: GuardAbort | null } = { abort: null };

    try {
      const slotResult = await bookSlot({
        tableId: candidate.targetTable.id,
        venueId: input.venueId,
        date: new Date(candidate.authorization.serviceDate),
        window: {
          startTime: candidate.authorization.targetStartTime,
          endTime: candidate.authorization.targetEndTime,
        },
        partySize: candidate.authorization.partySize,
        excludeReservationId: candidate.reservation.id,
        checkHoldConflict: true,
        // No `override`, no `movingFrom` (closures must stop upgrades), no `ignoreBuffer`.
        gate: {
          channel: "online",
          bookingWindow: { member: candidate.reservation.memberWindow },
        },
        guard: async (tx) => {
          // Venue row is already FOR SHARE locked by bookSlot; re-read pilot switch & settings.
          const lockedVenueRow = await tx.venue.findUnique({
            where: { id: input.venueId },
            select: {
              id: true,
              timeUpgradeMode: true,
              hostEmergencyClose: true,
              ianaTimezone: true,
              settings: true,
            },
          });
          if (!lockedVenueRow || lockedVenueRow.timeUpgradeMode !== "ACTIVE") {
            state.abort = { kind: "paused", reason: "venue_paused" };
            return { code: "CONFLICT", message: "Time upgrades are paused" };
          }
          if (lockedVenueRow.hostEmergencyClose) {
            state.abort = { kind: "paused", reason: "venue_emergency_close" };
            return { code: "CONFLICT", message: "Venue is emergency closed" };
          }

          const existing = await tx.reservationTimeUpgradeOpeningEvent.findUnique({
            where: { venueId_eventKey: { venueId: input.venueId, eventKey: input.eventKey } },
            select: { id: true },
          });
          if (existing) {
            state.abort = { kind: "duplicate" };
            return { code: "CONFLICT", message: "Opening event already processed" };
          }

          const stale = await checkOpeningStale(tx, input, now);
          if (stale !== null) {
            state.abort = { kind: "stale", reason: stale };
            return { code: "CONFLICT", message: "Opening is stale" };
          }

          // Lock table rows BEFORE reservations and authorizations so lock order matches
          // tableService.updateStatus (tables -> reservations/authorizations) and cannot
          // form a 40P01 deadlock cycle.
          const [origTableRow] = await tx.$queryRaw<LockedTableRow[]>`
            SELECT id, venue_id AS "venueId", is_active AS "isActive",
                   capacity, min_covers AS "minCovers", max_covers AS "maxCovers",
                   priority, features, upgrade_fee_cents AS "upgradeFeeCents",
                   minimum_spend_cents AS "minimumSpendCents"
            FROM "tables"
            WHERE id = ${candidate.reservation.tableId}
            FOR SHARE
          `;
          const targetTableRow =
            candidate.targetTable.id === candidate.reservation.tableId
              ? origTableRow
              : (
                  await tx.$queryRaw<LockedTableRow[]>`
                    SELECT id, venue_id AS "venueId", is_active AS "isActive",
                           capacity, min_covers AS "minCovers", max_covers AS "maxCovers",
                           priority, features, upgrade_fee_cents AS "upgradeFeeCents",
                           minimum_spend_cents AS "minimumSpendCents"
                    FROM "tables"
                    WHERE id = ${candidate.targetTable.id}
                    FOR SHARE
                  `
                )[0];

          // Lock reservation and authorization rows to serialize with manual edits & withdrawals.
          const [lockedRes] = await tx.$queryRaw<LockedReservationRow[]>`
            SELECT id, venue_id AS "venueId", status::text AS status, date,
                   start_time AS "startTime", end_time AS "endTime",
                   party_size AS "partySize", table_id AS "tableId",
                   combination_id AS "combinationId", event_id AS "eventId",
                   experience, preferred_section_id AS "preferredSectionId",
                   seating_preference::text AS "seatingPreference",
                   override_reason AS "overrideReason",
                   override_limits AS "overrideLimits",
                   member_window AS "memberWindow",
                   updated_at AS "updatedAt",
                   guest_email AS "guestEmail",
                   guest_phone AS "guestPhone"
            FROM "reservations"
            WHERE id = ${candidate.reservation.id} AND venue_id = ${input.venueId}
            FOR UPDATE
          `;
          if (!lockedRes) {
            state.abort = { kind: "candidate", reason: "reservation_missing" };
            return { code: "CONFLICT", message: "Reservation no longer exists" };
          }
          // The original table was locked using candidate.reservation.tableId before locking
          // the reservation row; bail cleanly if the reservation moved to another table meanwhile.
          if (lockedRes.tableId !== candidate.reservation.tableId) {
            state.abort = { kind: "candidate", reason: "reservation_terms_changed" };
            return { code: "CONFLICT", message: "Reservation table changed concurrently" };
          }

          const [lockedAuth] = await tx.$queryRaw<LockedAuthRow[]>`
            SELECT id, venue_id AS "venueId", reservation_id AS "reservationId",
                   status::text AS status, explicit_opt_in AS "explicitOptIn",
                   service_date AS "serviceDate",
                   original_start_time AS "originalStartTime",
                   original_end_time AS "originalEndTime",
                   target_start_time AS "targetStartTime",
                   target_end_time AS "targetEndTime",
                   target_local_time AS "targetLocalTime",
                   iana_timezone AS "ianaTimezone",
                   party_size AS "partySize",
                   duration_minutes AS "durationMinutes",
                   version,
                   authorized_at AS "authorizedAt",
                   expires_at AS "expiresAt"
            FROM "reservation_time_upgrade_authorizations"
            WHERE id = ${candidate.authorization.id} AND venue_id = ${input.venueId}
            FOR UPDATE
          `;
          if (!lockedAuth) {
            state.abort = { kind: "candidate", reason: "auth_missing" };
            return { code: "CONFLICT", message: "Authorization no longer exists" };
          }

          const [depositRow] = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "deposits" WHERE reservation_id = ${lockedRes.id} FOR SHARE
          `;

          const terms = checkTimeUpgradeCommitTerms({
            venue: {
              id: lockedVenueRow.id,
              timeUpgradeMode: lockedVenueRow.timeUpgradeMode,
              hostEmergencyClose: lockedVenueRow.hostEmergencyClose,
              ianaTimezone: lockedVenueRow.ianaTimezone,
              settings: asVenueSettings(lockedVenueRow.settings),
            },
            authorization: lockedAuth,
            reservation: {
              ...lockedRes,
              overrideLimits: lockedRes.overrideLimits ?? [],
              hasDeposit: depositRow !== undefined,
            },
            originalTable: mapLockedTable(origTableRow),
            targetTable: mapLockedTable(targetTableRow),
            expectedAuthVersion: candidate.authorization.version,
            expectedReservationUpdatedAt: candidate.reservation.updatedAt,
            expectedReservationTableId: candidate.reservation.tableId,
            slotStartTime: input.slotStartTime,
            serviceDate: input.serviceDate,
            now,
            requireActiveMode: true,
            availableChannels,
          });
          if (!terms.ok) {
            state.abort = { kind: "candidate", reason: terms.reason };
            return { code: "CONFLICT", message: `Upgrade precondition failed: ${terms.reason}` };
          }

          return undefined;
        },
        write: async (tx) => {
          // 1. Move reservation atomically, preserving identity, guest fields, metadata & deposit state.
          const movedRes = await tx.reservation.updateMany({
            where: {
              id: candidate.reservation.id,
              venueId: input.venueId,
              status: "CONFIRMED",
              updatedAt: candidate.reservation.updatedAt,
              startTime: candidate.authorization.originalStartTime,
              endTime: candidate.authorization.originalEndTime,
              partySize: candidate.authorization.partySize,
              tableId: candidate.reservation.tableId,
            },
            data: {
              startTime: candidate.authorization.targetStartTime,
              endTime: candidate.authorization.targetEndTime,
              tableId: candidate.targetTable.id,
            },
          });
          if (movedRes.count !== 1) {
            throw new Error("reservation_cas_mismatch");
          }

          // 2. Consume authorization exactly once.
          const consumed = await tx.reservationTimeUpgradeAuthorization.updateMany({
            where: {
              id: candidate.authorization.id,
              venueId: input.venueId,
              reservationId: candidate.reservation.id,
              status: "ACTIVE",
              version: candidate.authorization.version,
              expiresAt: { gt: now },
            },
            data: {
              status: "CONSUMED",
              consumedAt: now,
              version: { increment: 1 },
            },
          });
          if (consumed.count !== 1) {
            throw new Error("authorization_cas_mismatch");
          }

          // 3. Record reservation move event with time-upgrade system actor.
          const eventRow = await recordReservationEvent(tx, {
            reservationId: candidate.reservation.id,
            venueId: input.venueId,
            kind: "moved",
            actor: TIME_UPGRADE_SYSTEM_ACTOR,
            from: toEventState({
              status: "CONFIRMED",
              tableId: candidate.reservation.tableId,
              date: candidate.reservation.date,
              startTime: candidate.reservation.startTime,
              endTime: candidate.reservation.endTime,
              partySize: candidate.reservation.partySize,
            }),
            to: toEventState({
              status: "CONFIRMED",
              tableId: candidate.targetTable.id,
              date: candidate.reservation.date,
              startTime: candidate.authorization.targetStartTime,
              endTime: candidate.authorization.targetEndTime,
              partySize: candidate.reservation.partySize,
            }),
          });
          if (!eventRow) {
            throw new Error("reservation_event_missing");
          }

          // 4. Persist durable notification intent (non-PII scheduling snapshot).
          const notificationRow = await tx.reservationTimeUpgradeNotification.create({
            data: {
              venueId: input.venueId,
              reservationId: candidate.reservation.id,
              authorizationId: candidate.authorization.id,
              openingEventKey: input.eventKey,
              kind: TIME_UPGRADE_NOTIFICATION_KIND,
              status: "PENDING",
              idempotencyKey: `time-upgrade-moved:${candidate.authorization.id}`,
              payload: buildNotificationPayload({
                reservation: candidate.reservation,
                authorization: candidate.authorization,
                previousTableId: candidate.reservation.tableId,
                targetTableId: candidate.targetTable.id,
              }),
            },
          });

          // 5. Commit opening event idempotency record together with the move.
          await tx.reservationTimeUpgradeOpeningEvent.create({
            data: {
              venueId: input.venueId,
              eventKey: input.eventKey,
              source: input.source,
              serviceDate: input.serviceDate,
              slotStartTime: input.slotStartTime,
              slotEndTime: input.slotEndTime ?? null,
              tableId: candidate.targetTable.id,
              sourceReservationId: input.sourceReservationId ?? null,
              sourceHoldId: input.sourceHoldId ?? null,
              mode: "ACTIVE",
              outcome: "MATCHED_MOVED",
              matchedAuthorizationId: candidate.authorization.id,
              matchedReservationId: candidate.reservation.id,
              occurredAt: input.occurredAt,
            },
          });

          return {
            authorizationId: candidate.authorization.id,
            reservationId: candidate.reservation.id,
            notificationId: notificationRow.id,
            targetTableId: candidate.targetTable.id,
          };
        },
      });

      if (slotResult.ok) {
        const vacated: VacatedUpgradeSlot = {
          venueId: input.venueId,
          date: candidate.authorization.serviceDate,
          startTime: candidate.authorization.originalStartTime.toISOString(),
          tableId: candidate.reservation.tableId,
          partySize: candidate.authorization.partySize,
        };
        const handler = input.onVacatedSlot ?? vacatedSlotHandler;
        try {
          await handler(vacated);
        } catch (err) {
          serviceLog().warn(
            {
              err,
              venueId: input.venueId,
              eventKey: input.eventKey,
              reservationId: slotResult.value.reservationId,
              vacatedTableId: vacated.tableId,
            },
            "slot-alert backfill for upgrade-vacated slot failed"
          );
        }
        return {
          outcome: "moved",
          moved: true,
          observed: false,
          matchedAuthorizationId: slotResult.value.authorizationId,
          matchedReservationId: slotResult.value.reservationId,
          matchedNotificationId: slotResult.value.notificationId,
          targetTableId: slotResult.value.targetTableId,
        };
      }

      const abort = state.abort;
      if (abort?.kind === "paused") {
        return { outcome: "paused", moved: false, observed: false, reason: abort.reason };
      }
      if (abort?.kind === "duplicate") {
        return {
          outcome: "duplicate",
          moved: false,
          observed: false,
          reason: "duplicate_event_key",
        };
      }
      if (abort?.kind === "stale") {
        const staleReason = abort.reason;
        const inserted = await inVenueTransaction(prisma, input.venueId, (tx) =>
          recordOpeningEventIdempotent(tx, input, {
            mode: "ACTIVE",
            outcome: "STALE",
            reason: staleReason,
          })
        );
        return {
          outcome: inserted ? "stale" : "duplicate",
          moved: false,
          observed: false,
          reason: inserted ? staleReason : "duplicate_event_key",
        };
      }

      // Past-cutoff authorizations transition cleanly outside the rolled-back/aborted move attempt.
      if (abort?.kind === "candidate" && abort.reason === "auth_expired") {
        await expirePastCutoffAuthorization({
          venueId: input.venueId,
          authorizationId: candidate.authorization.id,
          now,
        });
      }
    } catch (err: unknown) {
      if (isOpeningEventUniqueViolation(err)) {
        // Concurrent identical opening event committed first; this transaction rolled back cleanly.
        return {
          outcome: "duplicate",
          moved: false,
          observed: false,
          reason: "duplicate_event_key",
        };
      }
      serviceLog().warn(
        {
          err,
          venueId: input.venueId,
          eventKey: input.eventKey,
          authorizationId: candidate.authorization.id,
        },
        "time_upgrade_attempt_rolled_back"
      );
      throw err;
    }
  }

  // No candidate committed. Record NO_MATCH idempotently so duplicate retries do not re-scan.
  const inserted = await inVenueTransaction(prisma, input.venueId, (tx) =>
    recordOpeningEventIdempotent(tx, input, {
      mode: "ACTIVE",
      outcome: "NO_MATCH",
      reason: "no_eligible_candidate",
    })
  );
  return {
    outcome: inserted ? "no_match" : "duplicate",
    moved: false,
    observed: false,
    reason: inserted ? "no_eligible_candidate" : "duplicate_event_key",
  };
}
