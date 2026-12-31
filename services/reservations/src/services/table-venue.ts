import type { PartyFitTable } from "@mbe/types";
import { takesDepositsIn } from "@mbe/types";
import { prisma } from "./database.js";

/** ADR-002 problem detail for a request whose table is not in its venue. */
export const TABLE_NOT_IN_VENUE_DETAIL = "The requested table does not belong to this venue";

/**
 * Whether `tableId` names a table of `venueId`.
 *
 * Every write that takes a client-supplied `tableId` alongside a venue calls
 * this BEFORE it reads any conflict data: a member of venue A could otherwise
 * book, hold, or move onto a table of venue B, and the conflict answer (409 vs
 * success) would reveal whether venue B's slot is taken. A missing table and a
 * foreign one both answer `false`, so the rejection never reveals whether
 * another venue's table exists. Under `FORCE ROW LEVEL SECURITY` (ADR-026) a
 * foreign table reads as missing, so the answer is the same either way.
 */
export async function isTableInVenue(tableId: string, venueId: string): Promise<boolean> {
  const table = await prisma.table.findUnique({
    where: { id: tableId },
    select: { venueId: true },
  });
  return table?.venueId === venueId;
}

export interface TableFitWithPricing extends PartyFitTable {
  upgradeFeeCents: number | null;
}

/**
 * The table's party-fit fields, for `assertBookable` on every path where the
 * caller names the table. `undefined` when the row is missing (callers have
 * already rejected a foreign/missing table via {@link isTableInVenue}).
 */
export async function loadTableFit(tableId: string): Promise<PartyFitTable | undefined> {
  const table = await prisma.table.findUnique({
    where: { id: tableId },
    select: { capacity: true, minCovers: true, maxCovers: true },
  });
  return table
    ? { capacity: table.capacity, minCovers: table.minCovers, maxCovers: table.maxCovers }
    : undefined;
}

/**
 * Same as {@link loadTableFit} plus the table's current `upgradeFeeCents` so hold creation can
 * snapshot the upgrade fee in the same read (#12876).
 */
export async function loadTableFitWithPricing(
  tableId: string
): Promise<TableFitWithPricing | undefined> {
  const table = await prisma.table.findUnique({
    where: { id: tableId },
    select: {
      capacity: true,
      minCovers: true,
      maxCovers: true,
      upgradeFeeCents: true,
      venue: { select: { currencyCode: true } },
    },
  });
  if (!table) return undefined;
  const currencyCode = table.venue?.currencyCode;
  return {
    capacity: table.capacity,
    minCovers: table.minCovers,
    maxCovers: table.maxCovers,
    upgradeFeeCents:
      currencyCode && !takesDepositsIn(currencyCode) ? null : (table.upgradeFeeCents ?? null),
  };
}
