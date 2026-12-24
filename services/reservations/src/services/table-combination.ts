import type {
  TableCombination,
  CreateTableCombinationRequest,
  UpdateTableCombinationRequest,
} from "@mbe/types";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { bookableTableWhere } from "./bookable-tables.js";

type CombinationRow = {
  id: string;
  venueId: string;
  name: string;
  minSeats: number;
  maxSeats: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{ tableId: string }>;
};

const INCLUDE_MEMBERS = {
  members: { select: { tableId: true }, orderBy: { tableId: "asc" as const } },
} as const;

function serialize(row: CombinationRow): TableCombination {
  return {
    id: row.id,
    venueId: row.venueId,
    name: row.name,
    tableIds: row.members.map((m) => m.tableId),
    minSeats: row.minSeats,
    maxSeats: row.maxSeats,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export type TableCombinationWriteError =
  "too_few_tables" | "invalid_seats" | "tables_not_found" | "duplicate_name" | "not_found";

export type TableCombinationWriteResult =
  { ok: true; combination: TableCombination } | { ok: false; error: TableCombinationWriteError };

export interface ResolvedActiveCombination {
  combinationId: string;
  name: string;
  tableId: string;
  tableIds: string[];
  minSeats: number;
  maxSeats: number;
}

export const tableCombinationService = {
  async list(venueId: string): Promise<TableCombination[]> {
    const rows = await prisma.tableCombination.findMany({
      where: { venueId },
      include: INCLUDE_MEMBERS,
      orderBy: { name: "asc" },
    });
    return rows.map(serialize);
  },

  async getById(venueId: string, combinationId: string): Promise<TableCombination | null> {
    const row = await prisma.tableCombination.findFirst({
      where: { id: combinationId, venueId },
      include: INCLUDE_MEMBERS,
    });
    return row ? serialize(row) : null;
  },

  async create(
    venueId: string,
    data: CreateTableCombinationRequest
  ): Promise<TableCombinationWriteResult> {
    const tableIds = [...new Set(data.tableIds)].sort();
    if (tableIds.length < 2) return { ok: false, error: "too_few_tables" };
    if (data.minSeats < 1 || data.minSeats > data.maxSeats) {
      return { ok: false, error: "invalid_seats" };
    }

    try {
      const row = await inVenueTransaction(prisma, venueId, async (tx) => {
        const count = await tx.table.count({
          where: { id: { in: tableIds }, venueId },
        });
        if (count !== tableIds.length) return null;

        return tx.tableCombination.create({
          data: {
            venueId,
            name: data.name.trim(),
            minSeats: data.minSeats,
            maxSeats: data.maxSeats,
            isActive: data.isActive ?? true,
            members: {
              create: tableIds.map((tableId) => ({ venueId, tableId })),
            },
          },
          include: INCLUDE_MEMBERS,
        });
      });

      if (!row) return { ok: false, error: "tables_not_found" };
      return { ok: true, combination: serialize(row) };
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, error: "duplicate_name" };
      throw error;
    }
  },

  async update(
    venueId: string,
    combinationId: string,
    data: UpdateTableCombinationRequest
  ): Promise<TableCombinationWriteResult> {
    const distinctTableIds =
      data.tableIds !== undefined ? [...new Set(data.tableIds)].sort() : undefined;
    if (distinctTableIds !== undefined && distinctTableIds.length < 2) {
      return { ok: false, error: "too_few_tables" };
    }

    try {
      const result = await inVenueTransaction(prisma, venueId, async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "table_combinations"
          WHERE id = ${combinationId} AND venue_id = ${venueId}
          FOR UPDATE
        `;
        if (locked.length === 0) return { ok: false as const, error: "not_found" as const };

        const existing = await tx.tableCombination.findFirst({
          where: { id: combinationId, venueId },
          include: INCLUDE_MEMBERS,
        });
        if (!existing) return { ok: false as const, error: "not_found" as const };

        const nextMin = data.minSeats ?? existing.minSeats;
        const nextMax = data.maxSeats ?? existing.maxSeats;
        if (nextMin < 1 || nextMin > nextMax) {
          return { ok: false as const, error: "invalid_seats" as const };
        }

        if (distinctTableIds !== undefined) {
          const count = await tx.table.count({
            where: { id: { in: distinctTableIds }, venueId },
          });
          if (count !== distinctTableIds.length) {
            return { ok: false as const, error: "tables_not_found" as const };
          }
          await tx.tableCombinationMember.deleteMany({
            where: { combinationId, venueId },
          });
          await tx.tableCombinationMember.createMany({
            data: distinctTableIds.map((tableId) => ({ venueId, combinationId, tableId })),
          });
        }

        const updated = await tx.tableCombination.update({
          where: { id: combinationId },
          data: {
            ...(data.name !== undefined ? { name: data.name.trim() } : {}),
            ...(data.minSeats !== undefined ? { minSeats: data.minSeats } : {}),
            ...(data.maxSeats !== undefined ? { maxSeats: data.maxSeats } : {}),
            ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          },
          include: INCLUDE_MEMBERS,
        });

        return { ok: true as const, combination: serialize(updated) };
      });
      return result;
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, error: "duplicate_name" };
      throw error;
    }
  },

  async delete(venueId: string, combinationId: string): Promise<boolean> {
    const result = await prisma.tableCombination.deleteMany({
      where: { id: combinationId, venueId },
    });
    return result.count > 0;
  },

  async resolveActiveCombination(
    venueId: string,
    combinationId: string,
    partySize: number
  ): Promise<ResolvedActiveCombination | null> {
    if (!prisma.tableCombination) return null;
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const row = await tx.tableCombination.findFirst({
        where: { id: combinationId, venueId, isActive: true },
        include: INCLUDE_MEMBERS,
      });
      if (!row) return null;
      if (partySize < row.minSeats || partySize > row.maxSeats) return null;
      const tableIds = [...new Set(row.members.map((m) => m.tableId))].sort();
      if (tableIds.length < 2 || !tableIds[0]) return null;
      const bookableCount = await tx.table.count({
        where: { ...bookableTableWhere(venueId), id: { in: tableIds } },
      });
      if (bookableCount !== tableIds.length) return null;
      return {
        combinationId: row.id,
        name: row.name,
        tableId: tableIds[0],
        tableIds,
        minSeats: row.minSeats,
        maxSeats: row.maxSeats,
      };
    });
  },
};
