import {
  toDateString,
  tableMaxCovers,
  partyFitsTable,
  type Reservation,
  type ReservationStatus,
  type Table,
  type CreateReservationRequest,
  type UpdateReservationRequest,
  type WalkInRequest,
  EVENT_HOLD_RELEASE_REASONS,
  type PaginatedResponse,
  type VenueSettings,
} from "@mbe/types";
import type { SoftLimit } from "@mbe/availability";
import { paginate, toPaginationMeta, isPrismaNotFound } from "@mbe/database";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { sittingsOf } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { assumeAppRole } from "./assume-app-role.js";
import { getCurrentVenueId, runWithVenueContext } from "./venue-context-store.js";
import { availabilityService } from "./availability.js";
import { assertBookable } from "./assert-bookable.js";
import { currentServiceDay } from "./current-service-day.js";
import { DEFAULT_WALK_IN_MINUTES, NOT_BOOKED_STATUSES } from "./slot-rules.js";
import { heldTableTakes } from "./own-table.js";
import { bookSlot, type SlotConflict } from "./book-slot.js";
import { toReservation, toTable } from "./serializers.js";
import { transitionReservation, ReservationTransitionError } from "./reservation-state-machine.js";
import { guestService } from "./guest.js";
import { resolveGuestLink } from "./guest-link.js";
import { latestBookingLocale } from "./win-back-store.js";
import { bookingNameMatch } from "./guest-search-text.js";
import { TableTransitionError, transitionTable } from "./table-state-machine.js";
import { recordTableEvent, staffTableActor, SYSTEM_TABLE_ACTOR } from "./table-events.js";
import {
  recordReservationEvent,
  toEventState,
  SYSTEM_ACTOR,
  type EventState,
  type ReservationEventActor,
} from "./reservation-events.js";
import { isTableInVenue, loadTableFit } from "./table-venue.js";
import { expireActiveTimeUpgradeAuthorizations } from "./time-upgrade-authorization.js";
import { tableCombinationService } from "./table-combination.js";
import { refused, type Refused } from "./booking-refusal.js";

export { ReservationTransitionError };

const COMBINATION_SELECT = {
  select: { members: { select: { tableId: true } } },
} as const;

/** What the staff reservation payload needs of an invite: whether it is live and its RSVP statuses (#8667). */
const INVITE_RSVP_SELECT = {
  select: { revokedAt: true, rsvps: { select: { status: true } } },
} as const;

/** The result every write returns when its table belongs to another venue. */
const TABLE_NOT_IN_VENUE = refused({ kind: "table_not_in_venue" });

export interface ListReservationsOptions {
  page: number;
  limit: number;
  date?: string;
  status?: ReservationStatus;
  tableId?: string;
  venueId?: string;
  guestId?: string;
  guestName?: string;
}

export type CreateReservationResult =
  | {
      success: true;
      reservation: Reservation;
      /**
       * The tables whose status was changed as part of creating the reservation.
       * Set by {@link reservationService.createWalkIn} when it flips them to
       * OCCUPIED in the same transaction as the reservation insert, so the route
       * can emit the `table:updated` SSE events only after the commit succeeds.
       */
      tables?: Table[];
    }
  | Refused;

/** Thrown inside the walk-in transaction so the reservation and table flip roll back (#9606). */
class WaitlistEntryNotWaitingError extends Error {}

/** A booking or an online hold needs the table before the walk-in would leave. */
const WALK_IN_TABLE_TAKEN = refused({
  kind: "unavailable",
  detail: "This table is not available for that long. Pick another table.",
  code: "table-needed-sooner",
});
/** Someone sits at the table, or it is still being cleared (#14731). */
const WALK_IN_TABLE_NOT_FREE = refused({
  kind: "unavailable",
  detail: "This table is not free. Pick another table, or clear this one first.",
  code: "table-not-free",
});

/** Thrown inside the walk-in transaction when the table is not free, so nothing is written (#14731). */
class TableNotFreeError extends Error {}

/** Marks a walk-in's table in use, only from a status the table state machine lets a party into. */
async function occupyFreeTable(
  tx: Prisma.TransactionClient,
  tableId: string,
  event: Pick<Parameters<typeof recordTableEvent>[1], "actor" | "reservationId">
) {
  const from = await tx.table.findUniqueOrThrow({
    where: { id: tableId },
    select: { status: true, venueId: true },
  });
  try {
    transitionTable(from.status, "OCCUPIED");
    // The status read above is part of the write: a status tap takes no table lock.
    const table = await tx.table.update({
      where: { id: tableId, status: from.status },
      data: { status: "OCCUPIED" },
    });
    await recordTableEvent(tx, {
      tableId,
      venueId: from.venueId,
      fromStatus: from.status,
      toStatus: "OCCUPIED",
      ...event,
    });
    return table;
  } catch (err: unknown) {
    if (err instanceof TableTransitionError || isPrismaNotFound(err)) throw new TableNotFreeError();
    throw err;
  }
}

/** True when the patch moves the reservation's slot (date, time or table). */
function isSlotMove(data: UpdateReservationRequest): boolean {
  return (
    data.date !== undefined ||
    data.startTime !== undefined ||
    data.endTime !== undefined ||
    data.tableId !== undefined ||
    data.combinationId !== undefined
  );
}

/** True when a patch alters terms covered by a time-upgrade authorization. */
function expiresTimeUpgradeOnPatch(data: UpdateReservationRequest): boolean {
  return isSlotMove(data) || data.partySize !== undefined || data.seatingPreference !== undefined;
}

export type UpdateReservationResult = { success: true; reservation: Reservation } | Refused;

/**
 * The columns that record a staff override. Only the limits the gate actually
 * passed count: an override sent for a slot that needed none is not stored.
 */
function overrideColumns(override: { reason: string } | undefined, limits: string[] | undefined) {
  if (!override || !limits || limits.length === 0) return {};
  return { overrideReason: override.reason.trim(), overrideLimits: limits };
}

const SLOT_CONFLICT = refused({
  kind: "unavailable",
  detail: "Time slot has a conflict with an existing reservation or hold",
  code: "slot-taken",
});

/** A staff create or move that {@link bookSlot} refused: the gate's verdict, else a conflict. */
function staffSlotFailure(conflict: SlotConflict): Refused {
  if (conflict.code === "NOT_BOOKABLE") {
    return refused({ kind: "gate_rejected", rejection: conflict.rejection });
  }
  return SLOT_CONFLICT;
}

/**
 * Merge-sort comparator matching `listByUserId`'s pre-#5369 `orderBy: [{
 * date: "desc" }, { startTime: "desc" }]` — needed once the per-venue fan-out
 * replaces that single query's own ordering with an in-process merge.
 */
function compareReservationDateDesc(
  a: { date: Date; startTime: Date },
  b: { date: Date; startTime: Date }
): number {
  const dateDiff = b.date.getTime() - a.date.getTime();
  return dateDiff !== 0 ? dateDiff : b.startTime.getTime() - a.startTime.getTime();
}

/** The tables each listed party has left while its booking runs, and those it sits at, by id. */
async function readSittings(
  tx: Prisma.TransactionClient,
  venueId: string | undefined,
  rows: readonly {
    id: string;
    tableId: string;
    startTime: Date;
    endTime: Date;
    status: string;
    combination?: { members: { tableId: string }[] } | null;
  }[]
): Promise<Map<string, Pick<Reservation, "leftTableIds" | "seatedTableIds">>> {
  if (!venueId) return new Map();
  const seatable = rows
    .filter((r) => r.status === "CONFIRMED")
    .map(({ id, tableId, startTime, endTime, combination }) => ({
      id,
      tableId,
      startTime,
      endTime,
      occupiedTableIds: combination?.members.map((m) => m.tableId) ?? [],
    }));
  const sittings = await sittingsOf(tx, venueId, new Date(), seatable);
  return new Map(
    [...sittings].map(([booking, { departure, seated }]) => [
      booking.id,
      {
        ...(departure ? { leftTableIds: departure.left } : {}),
        ...(seated.length > 0 ? { seatedTableIds: seated } : {}),
      },
    ])
  );
}

/** A staff edit lost to a concurrent change; the route answers 409 so the client reloads. */
const CHANGED_MEANWHILE = refused({
  kind: "unavailable",
  detail: "Reservation changed meanwhile; reload and retry",
  code: "booking-changed",
});

const CLOSED_WITHOUT_A_VISIT = ["CANCELLED", "NO_SHOW"];

const closesTable = (status: string) =>
  status === "COMPLETED" || CLOSED_WITHOUT_A_VISIT.includes(status);

/**
 * What closing a table adds to its guest's history, given the other tables of the same event: one
 * visit if any table completes, else one no-show when the last table closes. An unused table of a
 * party that came is not a no-show, and an event with every table cancelled counts nothing.
 * A venue closure cancels tables itself (`closure-apply.ts`) and never counts against a guest.
 */
function countedForGuest(
  status: string,
  siblings: readonly string[]
): "visit" | "no-show" | undefined {
  if (status === "COMPLETED") return siblings.includes("COMPLETED") ? undefined : "visit";
  if (!closesTable(status)) return undefined;
  const all = [status, ...siblings];
  const over = all.every((table) => CLOSED_WITHOUT_A_VISIT.includes(table));
  return over && all.includes("NO_SHOW") ? "no-show" : undefined;
}

export const reservationService = {
  async list(options: ListReservationsOptions): Promise<PaginatedResponse<Reservation>> {
    const { page, limit, date, status, tableId, venueId, guestId, guestName } = options;

    const where: Record<string, unknown> = {};
    if (date) {
      where.date = new Date(date);
    }
    if (status) {
      where.status = status;
    }
    if (tableId) {
      where.tableId = tableId;
    }
    if (venueId) {
      where.venueId = venueId;
    }
    if (guestId) {
      where.guestId = guestId;
    }
    // One guest's history reads newest first; a day's bookings read in the order they arrive. The
    // id keeps bookings that start together from moving between pages.
    const order = (guestId || guestName) && !date ? "desc" : "asc";

    const { reservations, total, sittings } = await inVenueTransaction(
      prisma,
      getCurrentVenueId(),
      async (tx) => {
        if (guestName) {
          const day = date ? new Date(date) : undefined;
          Object.assign(where, await bookingNameMatch(tx, guestName, venueId, day));
        }
        const rows = await tx.reservation.findMany({
          where,
          ...paginate({ page, limit }),
          orderBy: [{ date: order }, { startTime: order }, { id: "asc" }],
          include: {
            table: true,
            combination: COMBINATION_SELECT,
            guest: {
              select: { visitCount: true, communicationPreference: true, unsubscribed: true },
            },
            invites: INVITE_RSVP_SELECT,
          },
        });
        const count =
          page === 1 && rows.length < limit ? rows.length : await tx.reservation.count({ where });
        return {
          reservations: rows,
          total: count,
          sittings: await readSittings(tx, venueId, rows),
        };
      }
    );

    return {
      data: reservations.map((row) => ({ ...toReservation(row), ...sittings.get(row.id) })),
      pagination: toPaginationMeta(page, limit, total),
    };
  },

  /**
   * One guest's reservations for the guest-agent list (#13693). Filtered and ordered in the
   * query, so the limit applies to matching rows and not to the oldest ones.
   */
  async listForGuestScope(options: {
    venueId: string;
    guestId: string;
    scope: "upcoming" | "recent" | "all";
    limit: number;
    now: Date;
  }): Promise<Reservation[]> {
    const { venueId, guestId, scope, limit, now } = options;
    const closed = [...NOT_BOOKED_STATUSES, "COMPLETED" as const];
    const filter: Prisma.ReservationWhereInput =
      scope === "upcoming"
        ? { status: { notIn: closed }, endTime: { gte: now } }
        : scope === "recent"
          ? { OR: [{ status: { in: closed } }, { endTime: { lt: now } }] }
          : {};
    // A released event hold is a cancelled row, but the guest never had that booking. The null
    // branch is needed: SQL `NOT IN` drops rows that have no reason.
    const notReleasedHold: Prisma.ReservationWhereInput = {
      OR: [
        { cancellationReason: null },
        { cancellationReason: { notIn: [...EVENT_HOLD_RELEASE_REASONS] } },
      ],
    };

    const rows = await inVenueTransaction(prisma, venueId, (tx) =>
      tx.reservation.findMany({
        where: { venueId, guestId, ...filter, AND: [notReleasedHold] },
        orderBy: [{ startTime: scope === "upcoming" ? "asc" : "desc" }],
        take: limit,
        include: { table: true },
      })
    );
    return rows.map(toReservation);
  },

  /**
   * A diner's own reservations can span whatever venues they booked at
   * (ADR-026 §3.2 item 2, #5369) — a single `reservation.findMany({ where:
   * { userId } })` has no single venue to name, so it returns ZERO rows under
   * `FORCE ROW LEVEL SECURITY`. Fixed the same way as
   * {@link venueService.listForMember}: resolve the set of venues this user's
   * reservations span via `app_reservation_venue_ids_for_user()` (a
   * `SECURITY DEFINER` function, `prisma/migrations/20260925010000_add_rls_venue_resolution_functions`
   * — returns venue ids only, never a reservation row), then read each venue's
   * reservations inside its own `runWithVenueContext` and merge. Pagination
   * moves from the database into this function because the fan-out can no
   * longer express it as one query; the merge sort keeps today's
   * `date desc, startTime desc` ordering.
   */
  async listByUserId(
    userId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResponse<Reservation>> {
    const venueRows = await prisma.$transaction(async (tx) => {
      await assumeAppRole(tx);
      return tx.$queryRaw<{ app_reservation_venue_ids_for_user: string }[]>`
        SELECT * FROM app_reservation_venue_ids_for_user(${userId})`;
    });

    const perVenue = await Promise.all(
      venueRows.map(({ app_reservation_venue_ids_for_user: venueId }) =>
        runWithVenueContext(venueId, () =>
          prisma.reservation.findMany({
            where: { userId, venueId },
            orderBy: [{ date: "desc" }, { startTime: "desc" }],
            include: {
              table: true,
              combination: COMBINATION_SELECT,
              guest: {
                select: { visitCount: true, communicationPreference: true, unsubscribed: true },
              },
            },
          })
        )
      )
    );

    const reservations = perVenue.flat().sort(compareReservationDateDesc);
    const { skip, take } = paginate({ page, limit });

    return {
      data: reservations.slice(skip, skip + take).map(toReservation),
      pagination: toPaginationMeta(page, limit, reservations.length),
    };
  },

  async getById(id: string): Promise<Reservation | null> {
    const reservation = await prisma.reservation.findUnique({
      where: { id },
      include: {
        table: true,
        combination: COMBINATION_SELECT,
        guest: { select: { visitCount: true, communicationPreference: true, unsubscribed: true } },
        invites: INVITE_RSVP_SELECT,
      },
    });
    return reservation ? toReservation(reservation) : null;
  },

  /**
   * The booking-widget session that confirmed this reservation (#6304), or
   * `null` when the reservation does not exist or was created outside the
   * widget. Kept off the serialized `Reservation` so the capability token is
   * never echoed in an API response.
   */
  async getOriginSessionId(id: string): Promise<string | null> {
    const row = await prisma.reservation.findUnique({
      where: { id },
      select: { originSessionId: true },
    });
    return row?.originSessionId ?? null;
  },

  /**
   * Creates a reservation with conflict and pacing checks.
   * Used for staff direct booking (bypassing hold flow).
   */
  async createWithConflictCheck(
    data: CreateReservationRequest,
    userId?: string,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<CreateReservationResult> {
    const startTime = new Date(data.startTime);
    const endTime = new Date(data.endTime);

    // The named venue must own the table, checked before any conflict data is
    // read so the conflict answer can't reveal another venue's bookings.
    if (data.venueId && !(await isTableInVenue(data.tableId, data.venueId))) {
      return TABLE_NOT_IN_VENUE;
    }

    // Resolve the venue used for the pacing pre-check and the pacing/conflict
    // re-check under the lock. Prefer the request's venueId, else the table's.
    const venueId =
      data.venueId ??
      (await prisma.table.findUnique({ where: { id: data.tableId }, select: { venueId: true } }))
        ?.venueId ??
      null;

    let selectedTableId = data.tableId;
    let selectedTableIds: string[] | undefined;
    const selectedCombinationId = data.combinationId ?? null;
    if (selectedCombinationId) {
      if (!venueId) return TABLE_NOT_IN_VENUE;
      const resolvedCombo = await tableCombinationService.resolveActiveCombination(
        venueId,
        selectedCombinationId,
        data.partySize
      );
      if (!resolvedCombo) return TABLE_NOT_IN_VENUE;
      selectedTableId = resolvedCombo.tableId;
      selectedTableIds = resolvedCombo.tableIds;
    }

    // Staff do not pick a language: a guest who has booked here keeps theirs (#14807).
    const locale =
      venueId && data.guestId ? await latestBookingLocale(venueId, data.guestId) : undefined;

    if (venueId) {
      // Fetch venue settings + conflict slices once, then evaluate the single
      // canonical booking invariant (party fit + conflict) through assertBookable —
      // the same seam confirmHold and createWalkIn cross. Pacing is NOT checked
      // here (settings: null): it is a soft limit the booking gate judges below,
      // so a staff override with a reason can pass it.
      const { reservations, holds } = await availabilityService.fetchConflictData(
        venueId,
        data.date
      );

      const bookingError = assertBookable({
        tableId: selectedTableId,
        ...(selectedTableIds
          ? { tableIds: selectedTableIds }
          : { table: await loadTableFit(selectedTableId) }),
        window: { startTime, endTime },
        partySize: data.partySize,
        settings: null,
        reservations,
        holds,
      });

      if (bookingError?.code === "PARTY_DOES_NOT_FIT") {
        return refused({ kind: "party_does_not_fit", detail: bookingError.message });
      }
      if (bookingError?.code === "CONFLICT") {
        return SLOT_CONFLICT;
      }
    }

    // Restore the advisory-lock + transaction this staff-booking path silently
    // dropped: re-check conflicts under the per-table lock before committing so
    // two concurrent bookings of the same slot cannot both insert (#3113).
    const result = await bookSlot({
      tableId: selectedTableId,
      ...(selectedTableIds ? { tableIds: selectedTableIds } : {}),
      ...(selectedCombinationId ? { combinationId: selectedCombinationId } : {}),
      venueId,
      date: new Date(data.date),
      window: { startTime, endTime },
      partySize: data.partySize,
      checkHoldConflict: true,
      gate: { channel: "phone", override: data.override },
      write: async (tx, gated) => {
        const created = await tx.reservation.create({
          data: {
            date: new Date(data.date),
            startTime,
            endTime,
            partySize: data.partySize,
            tableId: selectedTableId,
            ...(selectedCombinationId ? { combinationId: selectedCombinationId } : {}),
            notes: data.notes ?? null,
            occasion: data.occasion ?? null,
            seatingPreference: data.seatingPreference ?? null,
            guestName: data.guestName ?? null,
            guestEmail: data.guestEmail ?? null,
            guestPhone: data.guestPhone ?? null,
            guestId: data.guestId ?? null,
            userId: userId ?? null,
            venueId: data.venueId ?? null,
            source: data.source ?? "staff",
            ...(locale ? { locale } : {}),
            ...overrideColumns(data.override, gated.overrideLimits),
          },
          include: {
            table: true,
            combination: COMBINATION_SELECT,
            guest: {
              select: { visitCount: true, communicationPreference: true, unsubscribed: true },
            },
          },
        });
        await recordReservationEvent(tx, {
          reservationId: created.id,
          venueId: created.venueId,
          kind: "created",
          actor,
          from: null,
          to: toEventState(created),
        });
        return created;
      },
    });

    if (!result.ok) return staffSlotFailure(result.conflict);

    return { success: true, reservation: toReservation(result.value) };
  },

  async update(
    id: string,
    data: UpdateReservationRequest,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<Reservation | null> {
    try {
      const updateData = {
        ...(data.date !== undefined && { date: new Date(data.date) }),
        ...(data.startTime !== undefined && {
          startTime: new Date(data.startTime),
        }),
        ...(data.endTime !== undefined && { endTime: new Date(data.endTime) }),
        ...(data.partySize !== undefined && { partySize: data.partySize }),
        ...(data.tableId !== undefined && { tableId: data.tableId }),
        ...(data.status !== undefined && { status: data.status }),
        ...(data.notes !== undefined && { notes: data.notes }),
        ...(data.occasion !== undefined && { occasion: data.occasion }),
        ...(data.seatingPreference !== undefined && { seatingPreference: data.seatingPreference }),
        ...(data.cancellationReason !== undefined && {
          cancellationReason: data.cancellationReason,
        }),
        ...(data.cancellationNote !== undefined && { cancellationNote: data.cancellationNote }),
      };

      // Status transitions go through an atomic compare-and-swap guarded on the
      // status we validated against, mirroring the deposit-service CAS
      // (`prisma.deposit.updateMany({ where: { id, status } })`). A bare
      // `update({ where: { id } })` lets two concurrent transitions — e.g.
      // duplicate cancel requests — both pass the state-machine check against
      // the same status snapshot and both write, firing duplicate
      // notifications. `count === 0` means another transition won the race;
      // returning null lets the caller short-circuit without re-notifying.
      if (data.status !== undefined) {
        const nextStatus = data.status;
        const existing = await prisma.reservation.findUnique({
          where: { id },
          select: {
            status: true,
            guestId: true,
            eventId: true,
            venueId: true,
            tableId: true,
            date: true,
            startTime: true,
            endTime: true,
            partySize: true,
          },
        });
        if (!existing) return null;
        try {
          // Throws ReservationTransitionError on invalid transition.
          transitionReservation(existing.status, data.status);
        } catch (err: unknown) {
          if (err instanceof ReservationTransitionError) {
            // Leave a trail for the refused transition in its own short
            // venue-scoped transaction, then rethrow unchanged.
            await inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
              await recordReservationEvent(tx, {
                reservationId: id,
                venueId: existing.venueId,
                kind: "transition_rejected",
                actor,
                from: toEventState(existing),
                to: { status: data.status } as EventState,
              });
            });
          }
          throw err;
        }

        // The status CAS plus write. Shared by both branches below so the
        // NO_SHOW guest-counter bump can be run against the same client
        // (transaction vs. bare prisma) as the status change.
        const writeStatusChange = async (
          client: Prisma.TransactionClient
        ): Promise<Prisma.ReservationGetPayload<{ include: { table: true } }> | null> => {
          const { count } = await client.reservation.updateMany({
            where: { id, status: existing.status },
            data: updateData,
          });
          if (count === 0) return null;

          // A Big Table event is one dinner over several tables (#15293). The row lock makes two
          // tables closed together see each other.
          let siblings: readonly { status: string }[] = [];
          if (existing.guestId && existing.eventId && closesTable(nextStatus)) {
            await client.$queryRaw`SELECT id FROM guests WHERE id = ${existing.guestId} FOR NO KEY UPDATE`;
            siblings = await client.reservation.findMany({
              where: {
                id: { not: id },
                venueId: existing.venueId,
                eventId: existing.eventId,
                guestId: existing.guestId,
              },
              select: { status: true },
            });
          }
          const counted = countedForGuest(
            nextStatus,
            siblings.map((table) => table.status)
          );

          if (counted === "no-show" && existing.guestId) {
            // Bump the guest's no-show counter (and thus risk score, which is
            // derived from it) in the SAME transaction as the status write
            // (#3231). A fire-and-forget write after commit could silently
            // under-count no-shows and never escalate the guest to "risky",
            // losing Deposit protection for exactly the guests who need it.
            await guestService.recordNoShow(existing.guestId, existing.startTime, client);
          }

          if (counted === "visit" && existing.guestId) {
            // Count the visit in the SAME transaction as the status CAS. The
            // CAS (`count === 0` returns above) plus the state machine's
            // terminal COMPLETED state mean exactly one caller ever reaches
            // this line per reservation, so visitCount cannot double-count.
            // spendAmount is deliberately omitted: no source captures spend
            // on completion yet, so lifetimeSpend stays untouched.
            await guestService.recordVisit(existing.guestId, existing.startTime, undefined, client);
          }

          if (
            data.status === "CANCELLED" ||
            data.status === "COMPLETED" ||
            data.status === "NO_SHOW"
          ) {
            await expireActiveTimeUpgradeAuthorizations(client, {
              venueId: existing.venueId,
              reservationId: id,
              reason:
                data.status === "CANCELLED"
                  ? "cancelled"
                  : data.status === "COMPLETED"
                    ? "completed"
                    : "no_show",
            });
          }

          const after = await client.reservation.findUnique({
            where: { id },
            include: { table: true },
          });
          if (after) {
            await recordReservationEvent(client, {
              reservationId: id,
              venueId: existing.venueId,
              kind:
                data.status === "CANCELLED"
                  ? "cancelled"
                  : data.status === "NO_SHOW"
                    ? "no_show"
                    : "status_changed",
              actor,
              from: toEventState(existing),
              to: toEventState(after),
            });
          }
          return after;
        };

        // Always an explicit transaction so the CAS, its side effects and the
        // event commit together. This `prisma.$transaction` call bypasses the
        // per-call auto-wrap `services/venue-scoped-prisma.ts` gives the
        // `prisma` export — set app.venue_id on THIS transaction's own `tx`
        // explicitly (ADR-026 part 6).
        const updated = await inVenueTransaction(prisma, getCurrentVenueId(), (tx) =>
          writeStatusChange(tx)
        );

        return updated ? toReservation(updated) : null;
      }

      const reservation = await inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
        const before = await tx.reservation.findUnique({
          where: { id },
          select: {
            status: true,
            venueId: true,
            tableId: true,
            date: true,
            startTime: true,
            endTime: true,
            partySize: true,
          },
        });
        if (!before) return null;
        const after = await tx.reservation.update({
          where: { id },
          data: updateData,
          include: { table: true },
        });
        await recordReservationEvent(tx, {
          reservationId: id,
          venueId: before.venueId,
          kind: "updated",
          actor,
          from: toEventState(before),
          to: toEventState(after),
        });
        if (expiresTimeUpgradeOnPatch(data)) {
          await expireActiveTimeUpgradeAuthorizations(tx, {
            venueId: before.venueId,
            reservationId: id,
            reason: "manual_edit",
          });
        }
        return after;
      });
      return reservation ? toReservation(reservation) : null;
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Updates a reservation with conflict checking.
   * Checks for conflicts when time or table is changed.
   */
  async updateWithConflictCheck(
    id: string,
    data: UpdateReservationRequest,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<UpdateReservationResult> {
    // Get the existing reservation
    const existing = await prisma.reservation.findUnique({
      where: { id },
    });

    if (!existing) {
      return refused({ kind: "reservation_not_found" });
    }

    // The move path below writes no status (no state-machine check, status CAS
    // or NO_SHOW/COMPLETED guest side effects), so a payload carrying both
    // would persist the move and silently drop the status (#6882). Refuse it;
    // the caller sends the status change as its own PATCH.
    if (data.status !== undefined && isSlotMove(data)) {
      return refused({
        kind: "invalid_request",
        detail:
          "A status change cannot be combined with a table or time change; send them as separate requests",
      });
    }

    // A cancelled (e.g. by a venue closure), no-show, or completed booking holds no slot:
    // a time/table edit would resurrect its window under a dead status or rewrite history.
    if (
      isSlotMove(data) &&
      (NOT_BOOKED_STATUSES.includes(existing.status) || existing.status === "COMPLETED")
    ) {
      return CHANGED_MEANWHILE;
    }

    // A move onto another venue's table is refused before the capacity and
    // conflict checks, either of which would reveal that table's size or
    // bookings. (A reservation with no venueId never reaches this through a
    // route: resolveVenueId answers null for it and the PATCH route 404s.)
    if (
      data.tableId !== undefined &&
      existing.venueId &&
      !(await isTableInVenue(data.tableId, existing.venueId))
    ) {
      return TABLE_NOT_IN_VENUE;
    }

    const nextPartySize = data.partySize ?? existing.partySize;
    // Resolve next combinationId: explicit patch wins, moving to a single table clears any prior combination.
    const nextCombinationId =
      data.combinationId !== undefined
        ? data.combinationId
        : data.tableId !== undefined
          ? null
          : (existing.combinationId ?? null);

    // A joined booking that stays put with the same party or a smaller one keeps the tables it
    // already holds, even if the combination's own limits or status changed since.
    const keepsJoin = !isSlotMove(data) && nextPartySize <= existing.partySize;

    let resolvedComboTableId: string | undefined;
    let resolvedComboTableIds: string[] | undefined;
    if (nextCombinationId && !keepsJoin) {
      const comboVenueId = existing.venueId;
      if (!comboVenueId) return TABLE_NOT_IN_VENUE;
      const resolvedCombo = await tableCombinationService.resolveActiveCombination(
        comboVenueId,
        nextCombinationId,
        nextPartySize
      );
      if (!resolvedCombo) {
        return data.combinationId !== undefined
          ? TABLE_NOT_IN_VENUE
          : refused({
              kind: "party_does_not_fit",
              detail: `Party size ${nextPartySize} does not fit this table combination`,
            });
      }
      resolvedComboTableId = resolvedCombo.tableId;
      resolvedComboTableIds = resolvedCombo.tableIds;
    }

    // The shared party-fit rule runs whenever partySize OR tableId changes,
    // independent of timeOrTableChanged below — a partySize-only edit is not a
    // slot move, and a table-only move keeps the old party, but either must
    // leave a party that fits the (possibly unchanged) assigned table (#5807,
    // #6559).
    // A party that stays at its table was accepted there, so its size is not judged again, nor
    // is a smaller one that is still over the limit (#14523).
    const keepsTable =
      !nextCombinationId &&
      !existing.combinationId &&
      (data.tableId ?? existing.tableId) === existing.tableId;
    let alreadyThere = keepsTable && nextPartySize === existing.partySize;
    if (
      !nextCombinationId &&
      !alreadyThere &&
      (data.partySize !== undefined || data.tableId !== undefined)
    ) {
      const partySize = nextPartySize;
      const table = await loadTableFit(data.tableId ?? existing.tableId);
      if (table && !partyFitsTable(table, partySize)) {
        const ceiling = tableMaxCovers(table);
        alreadyThere = keepsTable && heldTableTakes(table, existing.partySize, partySize);
        if (!alreadyThere) {
          return refused({
            kind: "party_does_not_fit",
            detail:
              partySize > ceiling
                ? `Party size ${partySize} exceeds table capacity of ${ceiling}`
                : `Party size ${partySize} is below the table minimum of ${table.minCovers}`,
          });
        }
      }
    }

    // A slot move, or a party-size increase, changes what the slot must hold, so
    // both cross the booking gate (max party, pacing). A status payload never
    // reaches the gated write (it writes no status), so it keeps the plain path.
    const needsGate =
      isSlotMove(data) ||
      (data.status === undefined &&
        data.partySize !== undefined &&
        data.partySize > existing.partySize);

    // Notes / preference / party-size-decrease edits need no gate or lock.
    if (!needsGate) {
      const reservation = await this.update(id, data, actor);
      if (!reservation) {
        return refused({ kind: "invalid_request", detail: "Failed to update reservation" });
      }
      return { success: true, reservation };
    }

    // Build the final slot values for the conflict check + the move write.
    const date = data.date ?? toDateString(existing.date);
    const startTime = data.startTime ? new Date(data.startTime) : existing.startTime;
    const endTime = data.endTime ? new Date(data.endTime) : existing.endTime;
    // One time sent alone meets the stored other one, which may have moved since it was read.
    if ((data.startTime || data.endTime) && endTime <= startTime) {
      return refused({ kind: "invalid_request", detail: "End time must be after start time" });
    }
    const tableId = resolvedComboTableId ?? data.tableId ?? existing.tableId;

    // Resolve venueId — prefer the reservation's own venueId, fall back to
    // the table's venueId if the reservation was created without one.
    const venueId =
      existing.venueId ??
      (await prisma.table.findUnique({ where: { id: tableId }, select: { venueId: true } }))
        ?.venueId ??
      null;

    if (venueId) {
      // Fetch venue settings + conflict slices once, then evaluate the single
      // canonical booking invariant (conflict) through assertBookable — the same
      // seam every other write path crosses. Exclude the current reservation
      // from the slices so a move doesn't conflict against itself. Pacing is a
      // soft limit judged by the booking gate below (settings: null here), so a
      // staff override with a reason can pass it.
      const { reservations, holds } = await availabilityService.fetchConflictData(venueId, date);
      const filteredReservations = reservations.filter((r) => r.id !== id);

      const bookingError = assertBookable({
        tableId,
        ...(resolvedComboTableIds ? { tableIds: resolvedComboTableIds } : {}),
        window: { startTime, endTime },
        partySize: nextPartySize,
        settings: null,
        reservations: filteredReservations,
        holds,
      });

      if (bookingError?.code === "CONFLICT") {
        return SLOT_CONFLICT;
      }
    }

    // Restore the advisory-lock + transaction this move path silently dropped:
    // re-check conflicts under the per-table lock (excluding this reservation)
    // before committing the move so two concurrent moves into the same slot
    // cannot both succeed (#3113). Status transitions never reach this path —
    // the modify route routes cancellations through cancel() — so a plain
    // update (no status CAS) is correct here.
    const updateData = {
      // A changed stay no longer represents the opening the guest accepted.
      ...(existing.experience &&
      (+startTime !== +existing.startTime ||
        +endTime !== +existing.endTime ||
        date !== toDateString(existing.date))
        ? { experience: Prisma.DbNull }
        : {}),
      ...(data.date !== undefined && { date: new Date(data.date) }),
      ...(data.startTime !== undefined && { startTime: new Date(data.startTime) }),
      ...(data.endTime !== undefined && { endTime: new Date(data.endTime) }),
      ...(data.partySize !== undefined && { partySize: data.partySize }),
      ...(resolvedComboTableId !== undefined
        ? { tableId: resolvedComboTableId }
        : data.tableId !== undefined && { tableId: data.tableId }),
      ...(data.combinationId !== undefined || data.tableId !== undefined
        ? { combinationId: nextCombinationId }
        : {}),
      ...(data.notes !== undefined && { notes: data.notes }),
      ...(data.occasion !== undefined && { occasion: data.occasion }),
      ...(data.seatingPreference !== undefined && { seatingPreference: data.seatingPreference }),
    };

    // The override this booking already carries (ADR-039): a re-check does not stop on its limits.
    const priorOverride =
      existing.overrideReason && existing.overrideLimits.length > 0
        ? { reason: existing.overrideReason, limits: existing.overrideLimits as SoftLimit[] }
        : undefined;

    const result = await bookSlot({
      tableId,
      ...(resolvedComboTableIds ? { tableIds: resolvedComboTableIds } : {}),
      ...(nextCombinationId ? { combinationId: nextCombinationId } : {}),
      venueId,
      date: new Date(date),
      window: { startTime, endTime },
      partySize: nextPartySize,
      alreadyThere,
      excludeReservationId: id,
      checkHoldConflict: true,
      gate: {
        channel: "phone",
        override: data.override,
        movingFrom: existing.startTime,
        // Only a booking that stays where it is may sit inside a buffer set after it was made.
        ignoreBuffer:
          startTime.getTime() === existing.startTime.getTime() &&
          endTime.getTime() === existing.endTime.getTime() &&
          tableId === existing.tableId &&
          nextCombinationId === (existing.combinationId ?? null),
        ...(priorOverride && { priorOverride: { limits: priorOverride.limits } }),
      },
      write: async (tx, gated) => {
        try {
          const moved = await tx.reservation.update({
            // Status + start CAS: a closure that cancelled or moved this booking
            // since `existing` was read makes this miss (P2025 -> null below)
            // instead of overwriting the closure's outcome.
            where: {
              id,
              status: existing.status,
              startTime: existing.startTime,
              // Its size was judged against the party and table read then (#14523).
              ...(alreadyThere && { partySize: existing.partySize, tableId: existing.tableId }),
            },
            // A re-judged slot replaces any earlier override: it stays only if
            // this move needed one.
            data: {
              ...updateData,
              overrideReason: null,
              overrideLimits: [],
              ...overrideColumns(data.override ?? priorOverride, gated.overrideLimits),
            },
            include: { table: true, combination: COMBINATION_SELECT },
          });
          await recordReservationEvent(tx, {
            reservationId: id,
            venueId: existing.venueId,
            kind: isSlotMove(data) ? "moved" : "updated",
            actor,
            from: toEventState(existing),
            to: toEventState(moved),
          });
          if (expiresTimeUpgradeOnPatch(data)) {
            await expireActiveTimeUpgradeAuthorizations(tx, {
              venueId: existing.venueId,
              reservationId: id,
              reason: "manual_edit",
            });
          }
          return moved;
        } catch (err: unknown) {
          if (isPrismaNotFound(err)) return null;
          throw err;
        }
      },
    });

    if (!result.ok) return staffSlotFailure(result.conflict);

    if (!result.value) {
      // The status/start CAS missed (or the row vanished): a closure or another edit got there first.
      return CHANGED_MEANWHILE;
    }

    return { success: true, reservation: toReservation(result.value) };
  },

  async createWalkIn(
    data: WalkInRequest,
    userId?: string,
    actor: ReservationEventActor = SYSTEM_ACTOR
  ): Promise<CreateReservationResult> {
    const now = new Date();

    // Refuse another venue's table before reading conflict data or flipping
    // its status to OCCUPIED.
    if (!(await isTableInVenue(data.tableId, data.venueId))) {
      return TABLE_NOT_IN_VENUE;
    }
    const joined = data.combinationId
      ? await tableCombinationService.resolveActiveCombination(
          data.venueId,
          data.combinationId,
          data.partySize
        )
      : null;
    if (data.combinationId && !joined) return TABLE_NOT_IN_VENUE;
    const tableId = joined?.tableId ?? data.tableId;
    const tableIds = joined?.tableIds ?? [tableId];

    // Walk-ins deliberately skip the availability gate, and with it the service buffer
    // (#10482: the host sees the table): only overlap refuses one. They are counted, never
    // refused (venue-availability breakdown § Booking gate), so Tonight's
    // coverCap does not apply here (#7765). The venue's own pacing rule below is
    // the pre-existing behaviour and stays.
    // Pre-check for conflicts and pacing before the transaction (which re-checks
    // to prevent TOCTOU races). Fetch the conflict slices once and use the
    // canonical assertBookable predicate (conflict + pacing in one call).
    const venue = await prisma.venue.findUnique({ where: { id: data.venueId } });
    // As long as a web booking would last: the turn times of the service it falls in (#14815).
    let stay = data.durationMinutes ?? DEFAULT_WALK_IN_MINUTES;
    if (venue && data.durationMinutes === undefined) {
      stay = await availabilityService.turnMinutes(venue, now, data.partySize, now);
    }
    const waiting = data.waitlistEntryId
      ? await prisma.waitlistEntry.findFirst({
          where: { id: data.waitlistEntryId, venueId: data.venueId },
          select: { guestPhone: true, guestEmail: true, locale: true },
        })
      : null;
    // As a web or staff booking does: a contact that matches a profile joins it (#14803).
    const link =
      waiting && !data.guestId
        ? await resolveGuestLink({
            venueId: data.venueId,
            guestPhone: waiting.guestPhone,
            guestEmail: waiting.guestEmail,
          })
        : null;
    const guestId = data.guestId ?? (link?.ok ? link.guestId : null);

    // Date only (no time component): the venue's service day, not the UTC date (#5096), and
    // after midnight still the day that opened (#14239).
    const dateStr = await currentServiceDay(data.venueId, now);
    const dateOnly = new Date(dateStr);

    const settings = (venue?.settings ?? null) as VenueSettings | null;
    const { reservations, holds } = await availabilityService.fetchConflictData(
      data.venueId,
      dateStr
    );

    const fit = joined ? { tableIds } : { table: await loadTableFit(tableId) };
    const endAfter = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    const judge = (end: Date) =>
      assertBookable({
        tableId,
        ...fit,
        window: { startTime: now, endTime: end },
        partySize: data.partySize,
        settings,
        reservations,
        holds,
      });
    let endTime = endAfter(stay);
    let bookingError = judge(endTime);
    // The host sees the table: a longer turn time alone never refuses a party that fits the
    // usual stay before the next booking.
    if (
      bookingError?.code === "CONFLICT" &&
      data.durationMinutes === undefined &&
      stay > DEFAULT_WALK_IN_MINUTES
    ) {
      endTime = endAfter(DEFAULT_WALK_IN_MINUTES);
      bookingError = judge(endTime);
    }

    if (bookingError?.code === "PARTY_DOES_NOT_FIT") {
      return refused({ kind: "party_does_not_fit", detail: bookingError.message });
    }
    if (bookingError?.code === "CONFLICT") {
      return WALK_IN_TABLE_TAKEN;
    }
    if (bookingError?.code === "PACING_EXCEEDED") {
      return refused({ kind: "unavailable", detail: bookingError.message, code: "over-pacing" });
    }

    // Shares the same advisory lock key as confirmHold so a walk-in create and
    // a concurrent hold creation/confirmation on the same table cannot both pass
    // and double-book. bookSlot re-checks reservation and hold conflicts under the lock.
    const result = await bookSlot({
      tableId,
      ...(joined ? { tableIds, combinationId: joined.combinationId } : {}),
      venueId: data.venueId,
      date: dateOnly,
      window: { startTime: now, endTime },
      partySize: data.partySize,
      checkHoldConflict: true,
      write: async (tx) => {
        // Create the reservation AND flip its tables to OCCUPIED in the SAME
        // transaction so the writes commit or roll back together. If a
        // table update throws, the reservation insert is aborted with it — no
        // orphaned reservation row, no table left showing AVAILABLE.
        const createdReservation = await tx.reservation.create({
          data: {
            date: dateOnly,
            startTime: now,
            endTime,
            partySize: data.partySize,
            tableId,
            ...(joined ? { combinationId: joined.combinationId } : {}),
            status: "CONFIRMED",
            guestName: data.guestName ?? "Walk-in",
            guestEmail: waiting?.guestEmail ?? null,
            guestPhone: waiting?.guestPhone ?? null,
            guestId,
            ...(waiting ? { locale: waiting.locale } : {}),
            userId: userId ?? null,
            venueId: data.venueId ?? null,
            source: "staff",
            notes: null,
            occasion: data.occasion ?? null,
            seatingPreference: data.seatingPreference ?? null,
          },
          include: {
            table: true,
            guest: {
              select: { visitCount: true, communicationPreference: true, unsubscribed: true },
            },
          },
        });

        await recordReservationEvent(tx, {
          reservationId: createdReservation.id,
          venueId: createdReservation.venueId,
          kind: "created",
          actor,
          from: null,
          to: toEventState(createdReservation),
        });

        const occupied = [];
        for (const id of tableIds) {
          occupied.push(
            await occupyFreeTable(tx, id, {
              actor:
                actor.type === "staff" ? staffTableActor(actor.id, actor.via) : SYSTEM_TABLE_ACTOR,
              reservationId: createdReservation.id,
            })
          );
        }

        // Seating a waitlist party: take them off the list in this same transaction, so a
        // failure can never leave them seated yet still waiting (and offered a second table).
        if (data.waitlistEntryId) {
          const seated = await tx.waitlistEntry.updateMany({
            where: {
              id: data.waitlistEntryId,
              venueId: data.venueId,
              status: { in: ["waiting", "notified"] },
            },
            data: { status: "seated" },
          });
          // Already seated on another device (or not this venue's): a second table would
          // double-seat them, so refuse and roll the whole walk-in back.
          if (seated.count === 0) throw new WaitlistEntryNotWaitingError();
        }

        return { reservation: createdReservation, tables: occupied };
      },
    }).catch((err: unknown) => {
      if (err instanceof WaitlistEntryNotWaitingError) return null;
      if (err instanceof TableNotFreeError) return "not-free" as const;
      throw err;
    });

    if (!result) {
      return refused({ kind: "waitlist_party_not_waiting" });
    }
    if (result === "not-free") {
      return WALK_IN_TABLE_NOT_FREE;
    }
    if (!result.ok) {
      return WALK_IN_TABLE_TAKEN;
    }

    return {
      success: true,
      reservation: toReservation(result.value.reservation),
      tables: result.value.tables.map(toTable),
    };
  },
};
