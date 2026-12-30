import {
  RECOVERY_CASE_SUMMARY_MAX,
  type CreateRecoveryCaseBody,
  type GuestNote,
  type RecoveryCase,
  type RecoveryCaseEvidenceSnapshot,
  type RecoveryCaseStatus,
  type RecoveryCaseTimingDeltas,
  type UpdateRecoveryCaseBody,
} from "@mbe/types";
import { currentServiceDateV2 } from "@mbe/availability";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { loadHours } from "./current-service-day.js";
import { prisma } from "./database.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { actedViaFrom } from "./reservation-events.js";
import { venueLocalDateString } from "./slot-rules.js";
import { getPhoneCountry } from "./venue-phone-country.js";

const MS_PER_MINUTE = 60_000;
const WAITLIST_LOWER_PAD_MS = 14 * 60 * MS_PER_MINUTE;
const WAITLIST_UPPER_PAD_MS = 38 * 60 * MS_PER_MINUTE;

const LONGEST_SITTING_MS = 24 * 60 * MS_PER_MINUTE;

/** The lowest rating that opens no recovery case, so its note is read on its own. */
const HAPPY_RATING = 4;
const GUEST_NOTES_WINDOW_MS = 30 * 24 * 60 * MS_PER_MINUTE;
const GUEST_NOTES_MAX = 20;

const TERMINAL_STATUSES: RecoveryCaseStatus[] = ["RESOLVED", "DISMISSED"];

export interface FeedbackEvidenceInput {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  submittedAt: Date;
}

export interface RecoveryCaseRow {
  id: string;
  venueId: string;
  status: RecoveryCaseStatus;
  source: "FEEDBACK" | "MANUAL";
  reservationId: string | null;
  feedbackId: string | null;
  summary: string;
  evidenceSnapshot: Prisma.JsonValue;
  resolutionNote: string | null;
  resolvedBySub: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateManualRecoveryCaseResult =
  { ok: true; data: RecoveryCase } | { ok: false; reason: "reservation_not_found" };

export type UpdateRecoveryCaseResult =
  { ok: true; data: RecoveryCase } | { ok: false; reason: "not_found" | "already_closed" };

function roundMinutes(diffMs: number): number {
  return Math.round(diffMs / MS_PER_MINUTE);
}

function toWire(row: RecoveryCaseRow): RecoveryCase {
  return {
    id: row.id,
    venueId: row.venueId,
    status: row.status,
    source: row.source,
    reservationId: row.reservationId,
    feedbackId: row.feedbackId,
    summary: row.summary,
    evidenceSnapshot: row.evidenceSnapshot as RecoveryCaseEvidenceSnapshot,
    resolutionNote: row.resolutionNote,
    resolvedBySub: row.resolvedBySub,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Formats a concise, deterministic summary line for a low-rating feedback case. */
export function summarizeFeedbackForRecoveryCase(input: {
  rating: number;
  tags?: readonly string[];
  comment?: string | null;
}): string {
  const trimmed = input.comment?.trim();
  const base = trimmed
    ? `${input.rating}-star feedback: ${trimmed}`
    : input.tags && input.tags.length > 0
      ? `${input.rating}-star feedback (${input.tags.join(", ")})`
      : `${input.rating}-star feedback`;
  return base.length <= RECOVERY_CASE_SUMMARY_MAX
    ? base
    : `${base.slice(0, RECOVERY_CASE_SUMMARY_MAX - 1)}…`;
}

function computeTimingDeltas(
  startTime: Date,
  endTime: Date,
  tableEvents: ReadonlyArray<{ fromStatus: string; toStatus: string; createdAt: Date }>
): RecoveryCaseTimingDeltas {
  const seatedEvent = tableEvents.find((e) => e.toStatus === "OCCUPIED") ?? null;
  const departedEvent =
    tableEvents
      .filter(
        (e) =>
          e.fromStatus === "OCCUPIED" &&
          e.toStatus !== "OCCUPIED" &&
          (!seatedEvent || e.createdAt.getTime() >= seatedEvent.createdAt.getTime())
      )
      .at(-1) ?? null;

  const seatedAt = seatedEvent?.createdAt ?? null;
  const departedAt = departedEvent?.createdAt ?? null;

  return {
    scheduledStartTime: startTime.toISOString(),
    scheduledEndTime: endTime.toISOString(),
    seatedAt: seatedAt?.toISOString() ?? null,
    departedAt: departedAt?.toISOString() ?? null,
    seatedDelayMinutes: seatedAt ? roundMinutes(seatedAt.getTime() - startTime.getTime()) : null,
    departedDeltaMinutes: departedAt
      ? roundMinutes(departedAt.getTime() - endTime.getTime())
      : null,
    diningDurationMinutes:
      seatedAt && departedAt ? roundMinutes(departedAt.getTime() - seatedAt.getTime()) : null,
  };
}

const TABLE_EVENT_SELECT = {
  id: true,
  tableId: true,
  fromStatus: true,
  toStatus: true,
  actorType: true,
  actedVia: true,
  createdAt: true,
} as const;

/**
 * The booking's table events, oldest first, with the clearing of each table the party sat at.
 * Clearing a table names no booking, so it is the first time the table left use after they sat.
 */
async function loadSittingEvents(
  tx: Prisma.TransactionClient,
  venueId: string,
  reservationId: string
) {
  const own = await tx.tableEvent.findMany({
    where: { venueId, reservationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: TABLE_EVENT_SELECT,
  });
  const seatings = own.filter((e) => e.toStatus === "OCCUPIED");
  if (seatings.length === 0) return own;
  const clearings = await tx.tableEvent.findMany({
    where: {
      venueId,
      fromStatus: "OCCUPIED",
      OR: seatings.map(({ tableId, createdAt }) => ({
        tableId,
        createdAt: { gte: createdAt, lt: new Date(createdAt.getTime() + LONGEST_SITTING_MS) },
      })),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: TABLE_EVENT_SELECT,
  });
  const left = seatings.flatMap(
    (sat) => clearings.find((e) => e.tableId === sat.tableId && e.createdAt >= sat.createdAt) ?? []
  );
  const all = new Map([...own, ...left].map((e) => [e.id, e]));
  return [...all.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * The entries of the booking's guest, however the phone was typed, on the booking's service day:
 * one made after midnight belongs to the night that is still running (ADR-029).
 */
async function sameGuestThatDay<T extends { guestPhone: string; createdAt: Date }>(
  tx: Prisma.TransactionClient,
  entries: readonly T[],
  booking: { venueId: string; guestPhone: string | null; serviceDate: string; ianaTimezone: string }
): Promise<T[]> {
  if (entries.length === 0) return [];
  const { venueId, serviceDate, ianaTimezone } = booking;
  const country = await getPhoneCountry(tx, venueId);
  const phone = normalizeGuestPhone(booking.guestPhone, country);
  const sameGuest = entries.filter(
    (entry) => phone !== null && normalizeGuestPhone(entry.guestPhone, country) === phone
  );
  if (sameGuest.length === 0) return [];
  const hours = await loadHours(venueId, sameGuest[0]!.createdAt, undefined, tx);
  return sameGuest.filter(({ createdAt }) => {
    const day = hours
      ? currentServiceDateV2(hours, createdAt)
      : venueLocalDateString(createdAt, ianaTimezone);
    return day === serviceDate;
  });
}

/**
 * Deterministically assembles the night-of audit snapshot inside the caller's
 * venue-scoped transaction (RLS enforced). Carries zero guest PII (no name,
 * email, or phone). Missing optional records yield `null` or empty arrays.
 */
export async function assembleRecoveryEvidence(
  tx: Prisma.TransactionClient,
  input: {
    venueId: string;
    reservationId?: string | null;
    feedback?: FeedbackEvidenceInput | null;
    now?: Date;
  }
): Promise<{ snapshot: RecoveryCaseEvidenceSnapshot; reservationFound: boolean }> {
  const assembledAt = (input.now ?? new Date()).toISOString();
  const feedbackSnapshot = input.feedback
    ? {
        id: input.feedback.id,
        rating: input.feedback.rating,
        tags: [...input.feedback.tags],
        comment: input.feedback.comment,
        submittedAt: input.feedback.submittedAt.toISOString(),
      }
    : null;

  if (!input.reservationId) {
    return {
      reservationFound: true,
      snapshot: {
        version: 1,
        assembledAt,
        venueId: input.venueId,
        reservation: null,
        timing: null,
        reservationEvents: [],
        tableEvents: [],
        waitlistEntries: [],
        deposit: null,
        feedback: feedbackSnapshot,
      },
    };
  }

  const reservation = await tx.reservation.findFirst({
    where: { id: input.reservationId, venueId: input.venueId },
    select: {
      id: true,
      date: true,
      startTime: true,
      endTime: true,
      partySize: true,
      status: true,
      tableId: true,
      source: true,
      guestPhone: true,
      cancellationReason: true,
      cancellationNote: true,
      overrideReason: true,
      overrideLimits: true,
      table: { select: { name: true } },
      venue: { select: { ianaTimezone: true } },
      deposit: {
        select: {
          id: true,
          amountCents: true,
          currency: true,
          status: true,
          forfeitOrigin: true,
          feeAmountCents: true,
          refundAmountCents: true,
          upgradeFeeChargedCents: true,
          postCaptureRefundCents: true,
          heldAt: true,
          appliedAt: true,
          refundedAt: true,
          forfeitedAt: true,
          uncollectableAt: true,
        },
      },
    },
  });

  if (!reservation) {
    return {
      reservationFound: false,
      snapshot: {
        version: 1,
        assembledAt,
        venueId: input.venueId,
        reservation: null,
        timing: null,
        reservationEvents: [],
        tableEvents: [],
        waitlistEntries: [],
        deposit: null,
        feedback: feedbackSnapshot,
      },
    };
  }

  const serviceDate = reservation.date.toISOString().slice(0, 10);
  const ianaTimezone = reservation.venue?.ianaTimezone ?? "UTC";

  const [reservationEvents, tableEvents, waitlistCandidates] = await Promise.all([
    tx.reservationEvent.findMany({
      where: { venueId: input.venueId, reservationId: reservation.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        kind: true,
        actorType: true,
        actedVia: true,
        fromState: true,
        toState: true,
        createdAt: true,
      },
    }),
    loadSittingEvents(tx, input.venueId, reservation.id),
    reservation.guestPhone
      ? tx.waitlistEntry.findMany({
          where: {
            venueId: input.venueId,
            createdAt: {
              gte: new Date(reservation.date.getTime() - WAITLIST_LOWER_PAD_MS),
              lt: new Date(reservation.date.getTime() + WAITLIST_UPPER_PAD_MS),
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            guestPhone: true,
            status: true,
            partySize: true,
            position: true,
            estimatedWaitMinutes: true,
            notifiedAt: true,
            expiresAt: true,
            createdAt: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const waitlistEntries = await sameGuestThatDay(tx, waitlistCandidates, {
    venueId: input.venueId,
    guestPhone: reservation.guestPhone,
    serviceDate,
    ianaTimezone,
  });

  const feedbackRow =
    feedbackSnapshot ??
    (await tx.guestFeedback
      .findUnique({
        where: { reservationId: reservation.id },
        select: { id: true, rating: true, tags: true, comment: true, submittedAt: true },
      })
      .then((row) =>
        row
          ? {
              id: row.id,
              rating: row.rating,
              tags: [...row.tags],
              comment: row.comment,
              submittedAt: row.submittedAt.toISOString(),
            }
          : null
      ));

  return {
    reservationFound: true,
    snapshot: {
      version: 1,
      assembledAt,
      venueId: input.venueId,
      reservation: {
        id: reservation.id,
        date: serviceDate,
        startTime: reservation.startTime.toISOString(),
        endTime: reservation.endTime.toISOString(),
        partySize: reservation.partySize,
        status: reservation.status,
        tableId: reservation.tableId,
        tableName: reservation.table?.name ?? null,
        source: reservation.source,
        cancellationReason: reservation.cancellationReason,
        cancellationNote: reservation.cancellationNote,
        overrideReason: reservation.overrideReason,
        overrideLimits: [...reservation.overrideLimits],
      },
      timing: computeTimingDeltas(reservation.startTime, reservation.endTime, tableEvents),
      reservationEvents: reservationEvents.map((e) => ({
        id: e.id,
        kind: e.kind,
        actorType: e.actorType,
        actedVia: actedViaFrom(e.actedVia),
        fromState: e.fromState,
        toState: e.toState,
        createdAt: e.createdAt.toISOString(),
      })),
      tableEvents: tableEvents.map((e) => ({
        id: e.id,
        tableId: e.tableId,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actorType: e.actorType,
        actedVia: actedViaFrom(e.actedVia),
        createdAt: e.createdAt.toISOString(),
      })),
      waitlistEntries: waitlistEntries.map((w) => ({
        id: w.id,
        status: w.status,
        partySize: w.partySize,
        position: w.position,
        estimatedWaitMinutes: w.estimatedWaitMinutes,
        notifiedAt: w.notifiedAt?.toISOString() ?? null,
        expiresAt: w.expiresAt?.toISOString() ?? null,
        createdAt: w.createdAt.toISOString(),
      })),
      deposit: reservation.deposit
        ? {
            id: reservation.deposit.id,
            amountCents: reservation.deposit.amountCents,
            currency: reservation.deposit.currency,
            status: reservation.deposit.status,
            forfeitOrigin: reservation.deposit.forfeitOrigin,
            feeAmountCents: reservation.deposit.feeAmountCents,
            refundAmountCents: reservation.deposit.refundAmountCents,
            upgradeFeeChargedCents: reservation.deposit.upgradeFeeChargedCents,
            postCaptureRefundCents: reservation.deposit.postCaptureRefundCents,
            heldAt: reservation.deposit.heldAt?.toISOString() ?? null,
            appliedAt: reservation.deposit.appliedAt?.toISOString() ?? null,
            refundedAt: reservation.deposit.refundedAt?.toISOString() ?? null,
            forfeitedAt: reservation.deposit.forfeitedAt?.toISOString() ?? null,
            uncollectableAt: reservation.deposit.uncollectableAt?.toISOString() ?? null,
          }
        : null,
      feedback: feedbackRow,
    },
  };
}

export function createRecoveryCaseService(client: PrismaClient = prisma) {
  return {
    async list(
      venueId: string,
      options: { status?: RecoveryCaseStatus } = {}
    ): Promise<RecoveryCase[]> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const rows = await tx.recoveryCase.findMany({
          where: {
            venueId,
            ...(options.status ? { status: options.status } : {}),
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        return rows.map((row) => toWire(row));
      });
    },

    /** What happy guests wrote in the last 30 days, newest first (#15045). */
    async listGuestNotes(venueId: string, now: Date = new Date()): Promise<GuestNote[]> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const rows = await tx.guestFeedback.findMany({
          where: {
            venueId,
            rating: { gte: HAPPY_RATING },
            comment: { not: null },
            submittedAt: { gte: new Date(now.getTime() - GUEST_NOTES_WINDOW_MS) },
          },
          select: {
            id: true,
            rating: true,
            tags: true,
            comment: true,
            submittedAt: true,
            reservation: { select: { id: true, guestName: true, date: true, startTime: true } },
          },
          orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
          take: GUEST_NOTES_MAX,
        });
        return rows.flatMap(({ comment, submittedAt, reservation, ...row }) =>
          comment?.trim()
            ? [
                {
                  ...row,
                  comment,
                  submittedAt: submittedAt.toISOString(),
                  reservation: {
                    id: reservation.id,
                    guestName: reservation.guestName,
                    date: reservation.date.toISOString().slice(0, 10),
                    startTime: reservation.startTime.toISOString(),
                  },
                },
              ]
            : []
        );
      });
    },

    async getById(venueId: string, id: string): Promise<RecoveryCase | null> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const row = await tx.recoveryCase.findFirst({
          where: { id, venueId },
        });
        return row ? toWire(row) : null;
      });
    },

    async createManual(
      venueId: string,
      input: CreateRecoveryCaseBody,
      now: Date = new Date()
    ): Promise<CreateManualRecoveryCaseResult> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const { snapshot, reservationFound } = await assembleRecoveryEvidence(tx, {
          venueId,
          reservationId: input.reservationId ?? null,
          now,
        });
        if (!reservationFound) {
          return { ok: false, reason: "reservation_not_found" } as const;
        }
        const created = await tx.recoveryCase.create({
          data: {
            venueId,
            status: "OPEN",
            source: "MANUAL",
            reservationId: input.reservationId ?? null,
            summary: input.summary.trim(),
            evidenceSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          },
        });
        return { ok: true, data: toWire(created) } as const;
      });
    },

    async update(
      venueId: string,
      id: string,
      input: UpdateRecoveryCaseBody,
      actorSub: string | null,
      now: Date = new Date()
    ): Promise<UpdateRecoveryCaseResult> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const existing = await tx.recoveryCase.findFirst({
          where: { id, venueId },
        });
        if (!existing) {
          return { ok: false, reason: "not_found" } as const;
        }
        if (TERMINAL_STATUSES.includes(existing.status)) {
          return { ok: false, reason: "already_closed" } as const;
        }

        const isClosing = input.status === "RESOLVED" || input.status === "DISMISSED";
        const data: Prisma.RecoveryCaseUpdateManyMutationInput = {
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.summary !== undefined ? { summary: input.summary.trim() } : {}),
          ...(input.resolutionNote !== undefined ? { resolutionNote: input.resolutionNote } : {}),
          ...(isClosing ? { resolvedAt: now, resolvedBySub: actorSub } : {}),
        };

        const updated = await tx.recoveryCase.updateMany({
          where: {
            id,
            venueId,
            status: { notIn: TERMINAL_STATUSES },
          },
          data,
        });
        if (updated.count === 0) {
          return { ok: false, reason: "already_closed" } as const;
        }

        const row = await tx.recoveryCase.findFirst({ where: { id, venueId } });
        if (!row) {
          return { ok: false, reason: "not_found" } as const;
        }
        return { ok: true, data: toWire(row) } as const;
      });
    },
  };
}

export const recoveryCaseService = createRecoveryCaseService();
