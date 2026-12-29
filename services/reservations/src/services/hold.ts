import { checkExperience } from "./golden-hour.js";
import {
  toDateString,
  type ReservationHold,
  type CreateHoldRequest,
  type VenueSettings,
} from "@mbe/types";
import type { ReservationHold as PrismaHold } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { bookingWindow, venueLocalDateString } from "./slot-rules.js";
import { assertBookable } from "./assert-bookable.js";
import { bookSlot } from "./book-slot.js";
import { isTableInVenue, loadTableFitWithPricing } from "./table-venue.js";
import { tableCombinationService } from "./table-combination.js";
import { refused, type Refused } from "./booking-refusal.js";
import {
  notifyHoldsReleased,
  releaseExpiringHolds,
  type ReleasedHoldOpening,
} from "./hold-expiry.js";

const DEFAULT_HOLD_DURATION = 10;

/** Expired holds released per sweep. */
const CLEANUP_BATCH_SIZE = 50;

function mapPrismaHold(hold: PrismaHold): ReservationHold {
  return {
    id: hold.id,
    venueId: hold.venueId,
    tableId: hold.tableId,
    ...(hold.combinationId !== undefined ? { combinationId: hold.combinationId } : {}),
    ...(hold.preferredSectionId !== undefined
      ? { preferredSectionId: hold.preferredSectionId }
      : {}),
    date: toDateString(hold.date),
    startTime: hold.startTime.toISOString(),
    endTime: hold.endTime.toISOString(),
    partySize: hold.partySize,
    sessionId: hold.sessionId,
    expiresAt: hold.expiresAt.toISOString(),
    createdAt: hold.createdAt.toISOString(),
    ...(hold.upgradeFeeCents != null ? { upgradeFeeCents: hold.upgradeFeeCents } : {}),
  };
}

export type CreateHoldResult = { success: true; hold: ReservationHold } | Refused;

const unavailable = (detail: string) => refused({ kind: "unavailable", detail });

/** Holds that no longer stand, as openings for the guests waiting for them. */
function releasedOpenings(
  holds: readonly Pick<
    PrismaHold,
    "id" | "venueId" | "date" | "startTime" | "endTime" | "tableId"
  >[]
): ReleasedHoldOpening[] {
  const occurredAt = new Date();
  return holds
    .filter((h) => h.date && h.startTime && h.endTime && h.tableId)
    .map((h) => ({
      id: h.id,
      venueId: h.venueId,
      serviceDate: toDateString(h.date),
      startTime: h.startTime,
      endTime: h.endTime,
      tableId: h.tableId,
      source: "hold_expiry",
      occurredAt,
    }));
}

export const holdService = {
  /**
   * Creates a hold on a time slot for a session.
   */
  async create(
    data: CreateHoldRequest,
    sessionId: string,
    options: {
      member?: boolean;
      waiveUpgradeFee?: boolean;
      /** The booking its guest is changing (#14304); it must not block its own replacement. */
      excludeReservationId?: string;
    } = {}
  ): Promise<CreateHoldResult> {
    const {
      venueId,
      date,
      time,
      partySize,
      tableId,
      combinationId,
      sectionId,
      holdDurationMinutes,
    } = data;

    // Get venue settings for hold duration
    const venue = await prisma.venue.findUnique({
      where: { id: venueId },
    });

    if (!venue) {
      return refused({ kind: "venue_not_found" });
    }

    const settings = venue.settings as VenueSettings | null;
    // Use request-provided duration, or fall back to venue setting, or default
    const holdDuration =
      holdDurationMinutes ?? settings?.holdDurationMinutes ?? DEFAULT_HOLD_DURATION;

    // Calculate times
    const startTime = new Date(time);

    // A verified member (#9625) holding past the public window gets flagged so
    // confirm re-checks the member token and a leaked hold id cannot widen public access.
    // The booking window itself is enforced by Gate 2 of the availability pipeline inside bookSlot.
    const now = new Date();
    const publicLatest = bookingWindow(settings, now, venue.ianaTimezone).latestLocalDate;
    const memberWindow =
      options.member === true &&
      publicLatest !== null &&
      venueLocalDateString(startTime, venue.ianaTimezone) > publicLatest;
    const opening = data.experienceId
      ? (
          await availabilityService.getDayAvailability(venueId, date, partySize, undefined, options)
        ).openings?.find(
          (o) =>
            o.experience.id === data.experienceId &&
            o.time === time &&
            o.end === data.acceptedDeparture &&
            (!tableId || o.tableId === tableId)
        )
      : undefined;
    if ((data.experienceId || data.acceptedDeparture) && !opening)
      return unavailable("Experience or departure time unavailable");
    const duration =
      opening?.experience.durationMinutes ??
      (await availabilityService.turnMinutes(venue, startTime, partySize, now));
    const endTime = new Date(startTime.getTime() + duration * 60 * 1000);
    const expiresAt = new Date(Date.now() + holdDuration * 60 * 1000);

    // A caller-named table must belong to the hold's venue, checked before any
    // conflict data is read so the answer can't reveal another venue's
    // bookings. confirmHold books the hold's own tableId, so this also keeps a
    // confirmed reservation inside its venue.
    if (tableId && !(await isTableInVenue(tableId, venueId))) {
      return refused({ kind: "table_not_in_venue" });
    }

    let selectedTableId = opening?.tableId ?? tableId;
    let selectedTableIds: string[] | undefined;
    let selectedCombinationId: string | undefined = combinationId;
    if (selectedCombinationId) {
      const resolvedCombo = await tableCombinationService.resolveActiveCombination(
        venueId,
        selectedCombinationId,
        partySize
      );
      if (!resolvedCombo) {
        return refused({ kind: "table_not_in_venue" });
      }
      selectedTableId = resolvedCombo.tableId;
      selectedTableIds = resolvedCombo.tableIds;
    }

    // Fetch reservations + holds once for both the conflict and pacing pre-checks.
    const { excludeReservationId } = options;
    const conflicts = await availabilityService.fetchConflictData(venueId, date, sessionId);
    const reservations = conflicts.reservations.filter((r) => r.id !== excludeReservationId);
    const { holds } = conflicts;

    // Snapshot the upgrade fee ONLY when the guest explicitly requested a table.
    // "Any table" (tableId omitted) is always free (`null`), even if auto-assigned to a priced table (#12876).
    let upgradeFeeCents: number | null = null;
    if (selectedTableIds && selectedTableId) {
      const bookingError = assertBookable({
        tableId: selectedTableId,
        tableIds: selectedTableIds,
        window: { startTime, endTime },
        partySize,
        settings: null,
        reservations,
        holds,
        excludeSessionId: sessionId,
      });

      if (bookingError) {
        return unavailable(bookingError.message);
      }
    } else if (!selectedTableId) {
      // Auto-assign a table (scoped to sectionId when the guest picked a section, #10485)
      const table = await availabilityService.findBestTable(
        venueId,
        date,
        startTime,
        endTime,
        partySize,
        sectionId,
        sessionId,
        excludeReservationId
      );

      if (table) {
        selectedTableId = table.id;
      } else if (typeof availabilityService.findBestCombination === "function") {
        const combo = await availabilityService.findBestCombination(
          venueId,
          date,
          startTime,
          endTime,
          partySize,
          sectionId,
          sessionId,
          excludeReservationId
        );
        if (!combo) {
          return unavailable("No available tables for this time slot");
        }
        selectedTableId = combo.tableId;
        selectedTableIds = [...combo.tableIds];
        selectedCombinationId = combo.combinationId;
      } else {
        return unavailable("No available tables for this time slot");
      }
    } else {
      // Pre-check: verify the provided table fits and is free. Pacing is the
      // availability gate's call (judgeBooking below), so `settings: null`
      // skips the legacy pacing rule here.
      const tableFit = await loadTableFitWithPricing(selectedTableId);
      const bookingError = assertBookable({
        tableId: selectedTableId,
        table: tableFit
          ? {
              capacity: tableFit.capacity,
              minCovers: tableFit.minCovers,
              maxCovers: tableFit.maxCovers,
            }
          : undefined,
        window: { startTime, endTime },
        partySize,
        settings: null,
        reservations,
        holds,
        excludeSessionId: sessionId,
      });

      if (bookingError) {
        return bookingError.code === "PARTY_DOES_NOT_FIT"
          ? refused({ kind: "party_does_not_fit", detail: bookingError.message })
          : unavailable(bookingError.message);
      }

      // Waive the upgrade fee for system-assigned holds (e.g. cancellation backfill, #12877)
      // so guests claiming an alert never inherit an unchosen table upgrade fee.
      upgradeFeeCents =
        !options.waiveUpgradeFee &&
        tableId &&
        tableFit?.upgradeFeeCents &&
        tableFit.upgradeFeeCents > 0
          ? tableFit.upgradeFeeCents
          : null;
    }

    // The new hold takes the place of this session's others, inside the booking's transaction.
    const replaced = await prisma.reservationHold.findMany({ where: { sessionId, venueId } });
    const result = await bookSlot({
      tableId: selectedTableId,
      ...(selectedTableIds ? { tableIds: selectedTableIds } : {}),
      ...(selectedCombinationId ? { combinationId: selectedCombinationId } : {}),
      venueId,
      date: new Date(date),
      window: { startTime, endTime },
      partySize,
      excludeSessionId: sessionId,
      excludeReservationId,
      checkHoldConflict: true,
      gate: {
        channel: "online",
        bookingWindow: { member: options.member === true },
        ...(sectionId ? { sectionId } : {}),
      },
      guard: opening
        ? (tx) => checkExperience(tx, venueId, opening.experience, startTime, endTime, partySize)
        : undefined,
      write: async (tx) => {
        await tx.reservationHold.deleteMany({ where: { sessionId, venueId } });
        return tx.reservationHold.create({
          data: {
            venueId,
            tableId: selectedTableId,
            ...(selectedCombinationId ? { combinationId: selectedCombinationId } : {}),
            ...(sectionId ? { preferredSectionId: sectionId } : {}),
            date: new Date(date),
            startTime,
            endTime,
            partySize,
            sessionId,
            expiresAt,
            memberWindow,
            upgradeFeeCents,
            ...(opening ? { experience: opening.experience } : {}),
          },
        });
      },
    });

    if (!result.ok) {
      return result.conflict.code === "NOT_BOOKABLE"
        ? refused({ kind: "gate_rejected", rejection: result.conflict.rejection })
        : unavailable("Table is not available for this time slot");
    }

    // A time this guest let go of goes to the next one waiting for it (#14291).
    const letGo = replaced.filter(
      (h) => h.tableId !== selectedTableId || h.startTime.getTime() !== startTime.getTime()
    );
    void notifyHoldsReleased(releasedOpenings(letGo)).catch(() => {});
    return { success: true, hold: mapPrismaHold(result.value) };
  },

  /**
   * Moves a live hold's expiry forward to `until` (the one extension, ADR-040) for the session
   * that owns it. Returns the hold, or null when it is gone, not the caller's, or already ran out.
   */
  async extendForPayment(
    id: string,
    sessionId: string,
    until: Date
  ): Promise<ReservationHold | null> {
    const now = new Date();
    // Idempotent: it only ever moves the expiry forward to `until`, a time the caller derives from
    // the deposit row (not from now), so a repeat or a retry changes nothing.
    await prisma.reservationHold.updateMany({
      where: { id, sessionId, expiresAt: { gt: now, lt: until } },
      data: { expiresAt: until },
    });
    const hold = await prisma.reservationHold.findUnique({ where: { id } });
    if (!hold || hold.sessionId !== sessionId || hold.expiresAt <= now) return null;
    return mapPrismaHold(hold);
  },

  /**
   * Gets a hold by ID.
   */
  async getById(id: string): Promise<ReservationHold | null> {
    const hold = await prisma.reservationHold.findUnique({
      where: { id },
    });

    if (!hold) return null;

    // Check if expired
    if (hold.expiresAt < new Date()) {
      // Release any deposit the guest authorised, then clean up the expired hold
      // The row stays when the release failed: the deposit is only visible through it, so the
      // next read retries instead of stranding an authorised intent.
      const released = await releaseExpiringHolds([{ id, venueId: hold.venueId }]);
      if (released.includes(id)) {
        const deleted = await prisma.reservationHold.deleteMany({ where: { id } });
        if (deleted.count > 0 && hold.date && hold.startTime && hold.endTime && hold.tableId) {
          void notifyHoldsReleased([
            {
              id,
              venueId: hold.venueId,
              serviceDate: toDateString(hold.date),
              startTime: hold.startTime,
              endTime: hold.endTime,
              tableId: hold.tableId,
              source: "hold_expiry",
              occurredAt: new Date(),
            },
          ]).catch(() => {});
        }
      }
      return null;
    }

    return mapPrismaHold(hold);
  },

  /**
   * Resolves the venue owning a hold, for authorization (`requireVenueAccess`)
   * only. Unlike `getById` it never deletes an expired hold, so the
   * authorization step has no side effects; the handler still reports expiry.
   * `reservation_holds` is not an RLS table, so this read needs no venue context.
   */
  async getVenueId(id: string): Promise<string | null> {
    const hold = await prisma.reservationHold.findUnique({
      where: { id },
      select: { venueId: true },
    });
    return hold?.venueId ?? null;
  },

  /**
   * Gets a hold by session ID for a venue.
   */
  async getBySessionId(sessionId: string, venueId: string): Promise<ReservationHold | null> {
    const hold = await prisma.reservationHold.findFirst({
      where: {
        sessionId,
        venueId,
        expiresAt: { gt: new Date() },
      },
    });

    return hold ? mapPrismaHold(hold) : null;
  },

  /**
   * Non-destructively peeks the venueId, stored serviceDate (ADR-029), and startTime of a hold
   * owned by `sessionId` so release callers can notify the time-based waitlist after deletion (ADR-042).
   */
  async peekSlot(
    id: string,
    sessionId: string
  ): Promise<{
    venueId: string;
    serviceDate: string;
    startTime: Date;
    endTime?: Date;
    tableId?: string;
  } | null> {
    const hold = await prisma.reservationHold.findFirst({
      where: { id, sessionId },
      select: { venueId: true, date: true, startTime: true, endTime: true, tableId: true },
    });
    return hold
      ? {
          venueId: hold.venueId,
          serviceDate: toDateString(hold.date),
          startTime: hold.startTime,
          ...(hold.endTime ? { endTime: hold.endTime } : {}),
          ...(hold.tableId ? { tableId: hold.tableId } : {}),
        }
      : null;
  },

  /**
   * Releases a hold, requiring the caller to prove ownership via the sessionId
   * (the high-entropy token returned at creation). Used by both authenticated
   * and public callers — the sessionId in the WHERE clause is what stops one
   * caller from releasing another's hold.
   */
  async release(id: string, sessionId: string): Promise<boolean> {
    try {
      const result = await prisma.reservationHold.deleteMany({
        where: { id, sessionId },
      });
      return result.count > 0;
    } catch {
      return false;
    }
  },

  /**
   * Cleans up expired holds.
   * When `venueId` is provided, only sweeps that venue's expired holds so one
   * venue's Stripe calls never block or couple another venue (ADR-040).
   */
  async cleanupExpired(venueId?: string): Promise<number> {
    // A capped, oldest-first batch: each hold may cost a Stripe call, and the rest wait for the
    // next sweep. Only holds whose release succeeded are deleted, by id, so a hold that expired
    // after this read (and was never released) is not swept away with its deposit still live.
    const expired = await prisma.reservationHold.findMany({
      where: { expiresAt: { lt: new Date() }, ...(venueId !== undefined ? { venueId } : {}) },
      select: {
        id: true,
        venueId: true,
        date: true,
        startTime: true,
        endTime: true,
        tableId: true,
      },
      orderBy: { expiresAt: "asc" },
      take: CLEANUP_BATCH_SIZE,
    });
    const released = expired.length > 0 ? await releaseExpiringHolds(expired) : [];
    const result = await prisma.reservationHold.deleteMany({
      where: { id: { in: released } },
    });
    if (result.count > 0) {
      const releasedSet = new Set(released);
      const openings = releasedOpenings(expired.filter((h) => releasedSet.has(h.id)));
      if (openings.length > 0) {
        void notifyHoldsReleased(openings).catch(() => {});
      }
    }
    return result.count;
  },

  /**
   * Should be called to opportunistically clean up expired holds.
   * Returns true if cleanup was performed.
   */
  async maybeCleanup(): Promise<boolean> {
    // 1% chance of cleanup
    if (Math.random() > 0.01) {
      return false;
    }

    await this.cleanupExpired();
    return true;
  },
};
