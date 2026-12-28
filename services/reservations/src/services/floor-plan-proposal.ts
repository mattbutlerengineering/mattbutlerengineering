import {
  TABLE_SHAPE_DEFAULTS,
  type FloorPlanBlocked,
  type FloorPlanProposalRow,
  type Table,
  type TableShapeMetadata,
} from "@mbe/types";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { toTable } from "./serializers.js";
import { venueUniqueNames } from "./floor-plan.js";
import { checkProposalRows } from "./floor-plan-proposal-check.js";
import { upcomingReservationWhere } from "./upcoming-reservation.js";

export type FloorPlanProposalOutcome =
  | { kind: "ok"; applied: Table[]; blocked: FloorPlanBlocked[] }
  | { kind: "blocked"; blocked: FloorPlanBlocked[] }
  | { kind: "stale"; tableIds: string[] }
  | { kind: "invalid"; detail: string }
  | { kind: "not_found" };

type Tx = Prisma.TransactionClient;
type TableRow = Prisma.TableGetPayload<object>;
type AddRow = Extract<FloorPlanProposalRow, { op: "add" }>;
type UpdateRow = Extract<FloorPlanProposalRow, { op: "update" }>;
type ChangeRow = Exclude<FloorPlanProposalRow, { op: "add" }>;

interface Plan {
  readonly id: string;
  readonly venueId: string;
}

const isChange = (row: FloorPlanProposalRow): row is ChangeRow => row.op !== "add";

/**
 * Locks the plan and the named tables until commit. A booking or hold insert
 * takes a key-share lock on its table, so none can land between the recheck and
 * the writes.
 */
async function lockForApply(tx: Tx, plan: Plan, tableIds: readonly string[]): Promise<boolean> {
  const [locked] = await tx.$queryRaw<Array<{ archivedAt: Date | null }>>`
    SELECT archived_at AS "archivedAt" FROM floor_plans WHERE id = ${plan.id} FOR UPDATE
  `;
  if (!locked || locked.archivedAt) return false;
  if (tableIds.length > 0) {
    const sortedIds = [...new Set(tableIds)].sort();
    await tx.$queryRaw`
      SELECT id FROM "tables" WHERE id IN (${Prisma.join(sortedIds)}) ORDER BY id FOR UPDATE
    `;
  }
  return true;
}

/** The first row that cannot be written whatever the bookings say, in words. */
async function invalidRow(
  tx: Tx,
  plan: Plan,
  rows: readonly FloorPlanProposalRow[]
): Promise<string | null> {
  const changes = rows.filter(isChange);
  if (new Set(changes.map((r) => r.tableId)).size !== changes.length) {
    return "A table appears in more than one row";
  }

  const removed = new Set(changes.filter((r) => r.op === "remove").map((r) => r.tableId));
  const venueTables = await tx.table.findMany({
    where: { venueId: plan.venueId },
    select: { id: true, name: true },
  });
  const taken = new Set(venueTables.filter((t) => !removed.has(t.id)).map((t) => t.name));
  const currentName = new Map(venueTables.map((t) => [t.id, t.name]));
  for (const row of rows) {
    if (row.op === "remove" || row.name === undefined) continue;
    if (row.op === "update" && row.name === currentName.get(row.tableId)) continue;
    if (taken.has(row.name)) return `A table called ${row.name} already exists`;
    taken.add(row.name);
  }

  const sectionIds = rows.flatMap((r) => (r.op === "add" && r.sectionId ? [r.sectionId] : []));
  if (sectionIds.length === 0) return null;
  const sections = await tx.floorPlanSection.findMany({
    where: { floorPlanId: plan.id },
    select: { id: true },
  });
  const onPlan = new Set(sections.map((s) => s.id));
  return sectionIds.every((id) => onPlan.has(id)) ? null : "A section is not on this floor plan";
}

/** Tables the rows name that are gone from the plan, or changed since they were read. */
function staleTableIds(rows: readonly ChangeRow[], tables: readonly TableRow[]): string[] {
  const byId = new Map(tables.map((t) => [t.id, t]));
  return rows
    .filter((r) => byId.get(r.tableId)?.updatedAt.toISOString() !== r.baseUpdatedAt)
    .map((r) => r.tableId);
}

/** Deletes a table with no history; otherwise takes it off the plan, as an archive does. */
async function removeTables(tx: Tx, plan: Plan, tables: readonly TableRow[]): Promise<void> {
  if (tables.length === 0) return;
  const venueTables = await tx.table.findMany({
    where: { venueId: plan.venueId },
    select: { name: true },
  });
  const archivedNames = venueUniqueNames(
    tables.map((t) => `${t.name} (archived)`),
    venueTables.map((t) => t.name),
    (name, n) => `${name.slice(0, -")".length)} ${n})`
  );
  const tableIds = tables.map((t) => t.id);
  // Tables joined to one of these no longer join, as when a table is deleted on its own.
  await tx.tableCombination.updateMany({
    where: { members: { some: { tableId: { in: tableIds } } } },
    data: { isActive: false },
  });
  const [reservationCounts, holdCounts] = await Promise.all([
    tx.reservation.groupBy({ by: ["tableId"], where: { tableId: { in: tableIds } }, _count: true }),
    tx.reservationHold.groupBy({
      by: ["tableId"],
      where: { tableId: { in: tableIds } },
      _count: true,
    }),
  ]);
  const history = new Map<string, number>();
  for (const row of [...reservationCounts, ...holdCounts]) {
    history.set(row.tableId, (history.get(row.tableId) ?? 0) + row._count);
  }

  const toDelete: string[] = [];
  for (const [i, table] of tables.entries()) {
    if ((history.get(table.id) ?? 0) === 0) {
      toDelete.push(table.id);
      continue;
    }
    await tx.table.update({
      where: { id: table.id },
      data: {
        name: archivedNames[i]!,
        isActive: false,
        floorPlanId: null,
        sectionId: null,
        shapeMetadata: Prisma.DbNull,
      },
    });
  }
  if (toDelete.length > 0) {
    await tx.table.deleteMany({ where: { id: { in: toDelete } } });
  }
}

/**
 * The most covers after a seat change. A table that took at least its seat count
 * follows a raise; otherwise the ceiling only comes down.
 */
function nextMaxCovers(table: TableRow, seats: number): number | null {
  const { maxCovers, capacity } = table;
  if (maxCovers === null) return null;
  return seats > capacity && maxCovers >= capacity
    ? Math.max(maxCovers, seats)
    : Math.min(maxCovers, seats);
}

/** The row's shape and position over the table's; a new shape takes its default size. */
function nextShape(row: UpdateRow, table: TableRow): Prisma.InputJsonValue | undefined {
  if (row.shape === undefined && row.x === undefined && row.y === undefined) return undefined;
  const current = (table.shapeMetadata as TableShapeMetadata | null) ?? {
    x: 0,
    y: 0,
    shape: "rectangle" as const,
    ...TABLE_SHAPE_DEFAULTS.rectangle,
  };
  const reshaped =
    row.shape && row.shape !== current.shape
      ? { shape: row.shape, ...TABLE_SHAPE_DEFAULTS[row.shape] }
      : {};
  return {
    ...current,
    ...reshaped,
    x: row.x ?? current.x,
    y: row.y ?? current.y,
  };
}

async function updateTable(tx: Tx, row: UpdateRow, table: TableRow): Promise<TableRow> {
  const shapeMetadata = nextShape(row, table);
  const { seats } = row;
  return tx.table.update({
    where: { id: table.id },
    data: {
      ...(row.name === undefined ? {} : { name: row.name }),
      // Covers stay within the new seat count, or the table would fit no party
      // (or still take a bigger one than it now seats).
      ...(seats === undefined
        ? {}
        : {
            capacity: seats,
            minCovers: Math.min(table.minCovers, seats),
            maxCovers: nextMaxCovers(table, seats),
          }),
      ...(shapeMetadata === undefined ? {} : { shapeMetadata }),
    },
  });
}

function addTable(tx: Tx, plan: Plan, row: AddRow): Promise<TableRow> {
  const { name, seats, shape, x, y, width, height, sectionId } = row;
  return tx.table.create({
    data: {
      name,
      capacity: seats,
      venueId: plan.venueId,
      floorPlanId: plan.id,
      sectionId: sectionId ?? null,
      shapeMetadata: { x, y, width, height, shape },
    },
  });
}

/** Removes first, so their names are free; then changes, then adds. */
async function writeRows(
  tx: Tx,
  plan: Plan,
  rows: readonly FloorPlanProposalRow[],
  tables: readonly TableRow[]
): Promise<Table[]> {
  const byId = new Map(tables.map((t) => [t.id, t]));
  await removeTables(
    tx,
    plan,
    rows.flatMap((r) => (r.op === "remove" ? [byId.get(r.tableId)!] : []))
  );
  const written: TableRow[] = [];
  for (const row of rows) {
    if (row.op === "update") written.push(await updateTable(tx, row, byId.get(row.tableId)!));
  }
  for (const row of rows) {
    if (row.op === "add") written.push(await addTable(tx, plan, row));
  }
  return written.map(toTable);
}

async function run(
  tx: Tx,
  plan: Plan,
  rows: readonly FloorPlanProposalRow[],
  dryRun: boolean
): Promise<FloorPlanProposalOutcome> {
  const changes = rows.filter(isChange);
  const tableIds = changes.map((r) => r.tableId);
  if (!dryRun && !(await lockForApply(tx, plan, tableIds))) return { kind: "not_found" };

  const tables = await tx.table.findMany({
    where: { id: { in: tableIds }, floorPlanId: plan.id },
  });
  if (!dryRun) {
    const stale = staleTableIds(changes, tables);
    if (stale.length > 0) return { kind: "stale", tableIds: stale };
  } else if (tables.length !== new Set(tableIds).size) {
    return { kind: "invalid", detail: "A table is not on this floor plan" };
  }

  const detail = await invalidRow(tx, plan, rows);
  if (detail) return { kind: "invalid", detail };

  const [rawBookings, rawHolds] = await Promise.all([
    tx.reservation.findMany({
      where: upcomingReservationWhere(tableIds),
      select: {
        id: true,
        tableId: true,
        guestName: true,
        date: true,
        startTime: true,
        partySize: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
      orderBy: { startTime: "asc" },
    }),
    tx.reservationHold.findMany({
      where: {
        OR: [
          { tableId: { in: tableIds } },
          { combination: { members: { some: { tableId: { in: tableIds } } } } },
        ],
        expiresAt: { gt: new Date() },
      },
      select: {
        tableId: true,
        partySize: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
  ]);
  const bookings = rawBookings.map(({ combination, ...b }) => ({
    ...b,
    ...(combination?.members.length
      ? { occupiedTableIds: combination.members.map((m) => m.tableId) }
      : {}),
  }));
  const holds = rawHolds.map(({ combination, ...h }) => ({
    ...h,
    ...(combination?.members.length
      ? { occupiedTableIds: combination.members.map((m) => m.tableId) }
      : {}),
  }));
  const blocked = checkProposalRows(rows, tables, bookings, holds);
  if (dryRun) return { kind: "ok", applied: [], blocked };
  if (blocked.length > 0) return { kind: "blocked", blocked };

  return { kind: "ok", applied: await writeRows(tx, plan, rows, tables), blocked: [] };
}

export const floorPlanProposalService = {
  /**
   * Checks `rows` against the plan and its upcoming bookings and, unless
   * `dryRun`, writes all of them in one transaction or none.
   */
  async propose(
    floorPlanId: string,
    rows: readonly FloorPlanProposalRow[],
    { dryRun }: { dryRun: boolean }
  ): Promise<FloorPlanProposalOutcome> {
    // Read through the venue-scoped client first: the explicit transaction
    // below sets app.venue_id itself (ADR-026 part 6), so it needs the venue.
    const found = await prisma.floorPlan.findFirst({
      where: { id: floorPlanId, archivedAt: null },
      select: { venueId: true },
    });
    if (!found) return { kind: "not_found" };
    const plan = { id: floorPlanId, venueId: found.venueId };

    return inVenueTransaction(prisma, plan.venueId, async (tx) => {
      return run(tx, plan, rows, dryRun);
    });
  },
};
