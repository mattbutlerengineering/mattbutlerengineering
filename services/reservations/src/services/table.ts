import type {
  Table,
  TableStatus,
  CreateTableRequest,
  UpdateTableRequest,
  PaginatedResponse,
} from "@mbe/types";
import { AppError } from "@mbe/types";
import { paginate, toPaginationMeta, isPrismaNotFound } from "@mbe/database";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import { recordTableEvent, staffTableActor } from "./table-events.js";
import { expireActiveTimeUpgradeAuthorizations } from "./time-upgrade-authorization.js";
import { recordReservationEvent, SYSTEM_ACTOR, toEventState } from "./reservation-events.js";
import type { ActedVia, ReservationEventActor } from "./reservation-events.js";
import { toTable } from "./serializers.js";
import { transitionTable, TableTransitionError } from "./table-state-machine.js";

export { TableTransitionError };

export class TableConcurrentUpdateError extends Error {
  constructor(id: string, status: string) {
    super(
      `Table ${id} concurrent update conflict: lost race moving to ${status}. Another status change completed first.`
    );
    this.name = "TableConcurrentUpdateError";
  }
}

const VALID_TABLE_STATUSES: TableStatus[] = ["AVAILABLE", "OCCUPIED", "DIRTY", "READY"];

/**
 * Update that touches minCovers/capacity/maxCovers: validate the merged row
 * (current values + request) so a partial update cannot leave
 * minCovers > (maxCovers ?? capacity). Read and write share one transaction and
 * the write is a compare-and-set on `updatedAt`, so a concurrent change to the
 * row between the read and the write fails with 409 instead of slipping an
 * invalid combination through. Returns null when the table does not exist.
 */
async function updateCovers(
  id: string,
  data: UpdateTableRequest,
  updateData: Prisma.TableUpdateInput
): Promise<Table | null> {
  return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
    const current = await tx.table.findUnique({ where: { id } });
    if (!current) return null;

    const minCovers = data.minCovers ?? current.minCovers;
    const capacity = data.capacity ?? current.capacity;
    const maxCovers = data.maxCovers ?? current.maxCovers;
    const effectiveMax = maxCovers ?? capacity;
    if (minCovers > effectiveMax) {
      throw new AppError(
        "TABLE_COVERS_INVALID",
        400,
        `minCovers (${minCovers}) cannot exceed the table's maximum covers (${effectiveMax}); the table would never fit any party.`
      );
    }

    try {
      // `update` (not `updateMany`) so relation ops (floorPlan/section connect)
      // are accepted; a stale `updatedAt` matches no row and raises P2025.
      const table = await tx.table.update({
        where: { id, updatedAt: current.updatedAt },
        data: updateData,
      });
      return toTable(table);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) {
        // P2025 is also raised for a nested connect to a missing floorPlan/section.
        // Prisma raises both from its engine (no failed SQL), so the transaction is
        // still usable: re-read to tell a lost race from a bad relation id.
        const latest = await tx.table.findUnique({ where: { id } });
        if (!latest || latest.updatedAt.getTime() === current.updatedAt.getTime()) return null;
        throw new AppError(
          "TABLE_CONCURRENT_UPDATE",
          409,
          `Table ${id} was changed by another request; reload and retry.`
        );
      }
      throw err;
    }
  });
}

/**
 * The party that sat down here has left: end its booking now, so the table can be used before the
 * planned end (#14357). A joined party has left once the last of its tables is cleared. The booking
 * stays CONFIRMED; completing the visit is a separate step.
 */
async function endStayOf(
  tx: Prisma.TransactionClient,
  tableId: string,
  venueId: string | null,
  actor: ReservationEventActor
): Promise<void> {
  if (venueId === null) return;
  const sitting = await tx.tableEvent.findFirst({
    where: { tableId, venueId, toStatus: "OCCUPIED" },
    orderBy: { createdAt: "desc" },
    select: { reservationId: true },
  });
  if (!sitting?.reservationId) return;
  const now = new Date();
  const booking = await tx.reservation.findFirst({
    where: {
      id: sitting.reservationId,
      venueId,
      status: "CONFIRMED",
      startTime: { lt: now },
      endTime: { gt: now },
    },
    include: { combination: { select: { members: { select: { tableId: true } } } } },
  });
  if (!booking) return;
  const others = (booking.combination?.members ?? [])
    .map((member) => member.tableId)
    .filter((memberId) => memberId !== tableId);
  if (others.length > 0) {
    const stillSeated = await tx.table.count({
      where: { id: { in: others }, status: "OCCUPIED" },
    });
    if (stillSeated > 0) return;
  }
  const ended = await tx.reservation.update({ where: { id: booking.id }, data: { endTime: now } });
  await recordReservationEvent(tx, {
    reservationId: booking.id,
    venueId,
    kind: "updated",
    actor,
    from: toEventState(booking),
    to: toEventState(ended),
  });
}

export const tableService = {
  async list(
    page: number,
    limit: number,
    activeOnly: boolean = false,
    venueId?: string
  ): Promise<PaginatedResponse<Table>> {
    // activeOnly means "bookable" (#8276): active AND on the venue's active
    // plan. Unfiltered lists still return every table so staff keep seeing
    // bookings on tables of an inactive plan.
    const where: Prisma.TableWhereInput =
      activeOnly && venueId
        ? bookableTableWhere(venueId)
        : { ...(activeOnly ? { isActive: true } : {}), ...(venueId ? { venueId } : {}) };

    const [tables, total] = await Promise.all([
      prisma.table.findMany({
        where,
        ...paginate({ page, limit }),
        orderBy: { name: "asc" },
      }),
      prisma.table.count({ where }),
    ]);

    return {
      data: tables.map(toTable),
      pagination: toPaginationMeta(page, limit, total),
    };
  },

  async getById(id: string): Promise<Table | null> {
    const table = await prisma.table.findUnique({ where: { id } });
    return table ? toTable(table) : null;
  },

  /**
   * Batched venue lookup for a set of table ids (one `findMany`, not N
   * `findUnique`s). Ids that don't resolve are simply absent from the result.
   * Runs on the ambient Prisma client, so it honors the caller's venue context.
   */
  async listVenueIdsByIds(ids: string[]): Promise<Array<{ id: string; venueId: string | null }>> {
    return prisma.table.findMany({
      where: { id: { in: ids } },
      select: { id: true, venueId: true },
    });
  },

  async create(data: CreateTableRequest): Promise<Table> {
    const minCovers = data.minCovers ?? 1;
    const effectiveMax = data.maxCovers ?? data.capacity;
    if (minCovers > effectiveMax) {
      throw new AppError(
        "TABLE_COVERS_INVALID",
        400,
        `minCovers (${minCovers}) cannot exceed the table's maximum covers (${effectiveMax}); the table would never fit any party.`
      );
    }

    const table = await prisma.table.create({
      data: {
        name: data.name,
        tableNumber: data.tableNumber ?? null,
        capacity: data.capacity,
        minCovers: data.minCovers ?? 1,
        maxCovers: data.maxCovers ?? null,
        location: data.location ?? null,
        priority: data.priority ?? 0,
        venueId: data.venueId ?? null,
        floorPlanId: data.floorPlanId ?? null,
        features: [...new Set(data.features ?? [])],
        upgradeFeeCents: data.upgradeFeeCents ?? null,
        minimumSpendCents: data.minimumSpendCents ?? null,
        shapeMetadata: data.shapeMetadata
          ? (data.shapeMetadata as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
      },
    });
    return toTable(table);
  },

  async update(id: string, data: UpdateTableRequest): Promise<Table | null> {
    try {
      const updateData: Prisma.TableUpdateInput = {};
      if (data.name !== undefined) updateData.name = data.name;
      if (data.tableNumber !== undefined) updateData.tableNumber = data.tableNumber;
      if (data.capacity !== undefined) updateData.capacity = data.capacity;
      if (data.minCovers !== undefined) updateData.minCovers = data.minCovers;
      if (data.maxCovers !== undefined) updateData.maxCovers = data.maxCovers;
      if (data.location !== undefined) updateData.location = data.location;
      if (data.isActive !== undefined) updateData.isActive = data.isActive;
      if (data.priority !== undefined) updateData.priority = data.priority;
      if (data.features !== undefined) updateData.features = { set: [...new Set(data.features)] };
      if (data.upgradeFeeCents !== undefined) updateData.upgradeFeeCents = data.upgradeFeeCents;
      if (data.minimumSpendCents !== undefined) {
        updateData.minimumSpendCents = data.minimumSpendCents;
      }
      if (data.floorPlanId !== undefined) {
        updateData.floorPlan = data.floorPlanId
          ? { connect: { id: data.floorPlanId } }
          : { disconnect: true };
      }
      if (data.sectionId !== undefined) {
        updateData.section = data.sectionId
          ? { connect: { id: data.sectionId } }
          : { disconnect: true };
      }
      if (data.shapeMetadata !== undefined) {
        updateData.shapeMetadata = data.shapeMetadata
          ? (data.shapeMetadata as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull;
      }

      if (
        data.minCovers === undefined &&
        data.capacity === undefined &&
        data.maxCovers === undefined
      ) {
        const table = await prisma.table.update({ where: { id }, data: updateData });
        return toTable(table);
      }
      return await updateCovers(id, data, updateData);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  async updateStatus(
    id: string,
    status: string,
    userId?: string,
    actedVia?: ActedVia | null,
    reservationId?: string
  ): Promise<Table | null> {
    if (!VALID_TABLE_STATUSES.includes(status as TableStatus)) {
      return null;
    }
    // Explicit transaction so the CAS and its event commit together. This call
    // bypasses the per-call auto-wrap `venue-scoped-prisma.ts` gives the
    // `prisma` export, so set app.venue_id on this `tx` ourselves (ADR-026 part 6).
    return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
      const current = await tx.table.findUnique({ where: { id } });
      if (!current) return null;
      let joinedTableIds: string[] = [];
      if (reservationId) {
        const party =
          status === "OCCUPIED"
            ? await tx.reservation.findFirst({
                where: {
                  id: reservationId,
                  OR: [{ tableId: id }, { combination: { members: { some: { tableId: id } } } }],
                  venueId: current.venueId,
                  status: "CONFIRMED",
                },
                select: { combination: { select: { members: { select: { tableId: true } } } } },
              })
            : null;
        if (!party) throw new TableConcurrentUpdateError(id, status);
        joinedTableIds = (party.combination?.members ?? [])
          .map((member) => member.tableId)
          .filter((tableId) => tableId !== id);
      }
      transitionTable(current.status, status as TableStatus);
      const { count } = await tx.table.updateMany({
        where: { id, status: current.status },
        data: { status: status as TableStatus },
      });
      if (count === 0) throw new TableConcurrentUpdateError(id, status);
      await recordTableEvent(tx, {
        tableId: id,
        venueId: current.venueId,
        fromStatus: current.status,
        toStatus: status as TableStatus,
        reservationId,
        actor: staffTableActor(userId, actedVia),
      });
      // The party sits at every joined table (#14289). One that is not free is left as it is.
      for (const tableId of joinedTableIds) {
        const joined = await tx.table.updateMany({
          where: { id: tableId, status: "AVAILABLE" },
          data: { status: "OCCUPIED" },
        });
        if (joined.count === 0) continue;
        await recordTableEvent(tx, {
          tableId,
          venueId: current.venueId,
          fromStatus: "AVAILABLE",
          toStatus: "OCCUPIED",
          reservationId,
          actor: staffTableActor(userId, actedVia),
        });
      }
      if (current.status === "OCCUPIED" && status === "DIRTY") {
        await endStayOf(
          tx,
          id,
          current.venueId,
          userId
            ? { type: "staff", id: userId, ...(actedVia ? { via: actedVia } : {}) }
            : SYSTEM_ACTOR
        );
      }
      if (status === "OCCUPIED" && reservationId) {
        await expireActiveTimeUpgradeAuthorizations(tx, {
          venueId: current.venueId,
          reservationId,
          reason: "seated",
        });
      }
      const table = await tx.table.findUnique({ where: { id } });
      return table ? toTable(table) : null;
    });
  },

  async delete(id: string): Promise<boolean> {
    try {
      const venueId = getCurrentVenueId();
      await inVenueTransaction(prisma, venueId, async (tx) => {
        if (tx.reservation && tx.reservationHold) {
          const now = new Date();
          const comboWhere = {
            ...(venueId ? { venueId } : {}),
            combination: { members: { some: { tableId: id } } },
          };
          const [upcomingComboReservation, activeComboHold] = await Promise.all([
            tx.reservation.findFirst({
              where: {
                ...comboWhere,
                status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] },
                endTime: { gt: now },
              },
              select: { id: true },
            }),
            tx.reservationHold.findFirst({
              where: {
                ...comboWhere,
                expiresAt: { gt: now },
              },
              select: { id: true },
            }),
          ]);
          if (upcomingComboReservation || activeComboHold) {
            const err = new Error(
              "Cannot delete a table that belongs to a combination with upcoming reservations or active holds. " +
                "Cancel those reservations, or wait a few minutes for holds to expire, then try again."
            ) as Error & { statusCode?: number };
            err.statusCode = 409;
            throw err;
          }
        }
        if (tx.tableCombination) {
          await tx.tableCombination.updateMany({
            where: { members: { some: { tableId: id } } },
            data: { isActive: false },
          });
        }
        await tx.table.delete({ where: { id } });
      });
      return true;
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return false;
      throw err;
    }
  },
};
