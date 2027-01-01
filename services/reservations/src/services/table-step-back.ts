import type { Table, TableStatus } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { UNDO_WINDOW_MS } from "./party-came.js";
import type { ActedVia } from "./reservation-events.js";
import { toTable } from "./serializers.js";
import { TableConcurrentUpdateError } from "./table.js";
import { recordTableEvent, staffTableActor } from "./table-events.js";
import { tableMachine } from "./table-state-machine.js";
import { getCurrentVenueId } from "./venue-context-store.js";

interface StepBack {
  status: TableStatus;
  forMs: number;
}

/** Two changes this close are one press: "Mark available" on a dirty table goes through Ready. */
const ONE_PRESS_MS = 3_000;

/**
 * The status a table can go back to, while its latest recorded change is fresh and nothing followed
 * it. A change that seated an open booking's party, or cleared its table, is not offered here:
 * the booking depends on it, and the clear has its own undo (#14683).
 */
async function stepBackOf(
  tx: Prisma.TransactionClient,
  table: { id: string; status: TableStatus }
): Promise<StepBack | null> {
  const latest = await tx.tableEvent.findFirst({
    where: { tableId: table.id },
    orderBy: { createdAt: "desc" },
    select: { fromStatus: true, toStatus: true, reservationId: true, createdAt: true },
  });
  if (!latest || latest.toStatus !== table.status || latest.reservationId) return null;
  // A step back is not itself stepped back: only a forward move is.
  if (!tableMachine.canTransition(latest.fromStatus, latest.toStatus)) return null;
  const forMs = latest.createdAt.getTime() + UNDO_WINDOW_MS - Date.now();
  if (forMs <= 0) return null;
  if (latest.toStatus === "DIRTY") {
    const sitting = await tx.tableEvent.findFirst({
      where: { tableId: table.id, toStatus: "OCCUPIED" },
      orderBy: { createdAt: "desc" },
      select: { reservationId: true },
    });
    const booking =
      sitting?.reservationId &&
      (await tx.reservation.findFirst({
        where: { id: sitting.reservationId, status: "CONFIRMED" },
        select: { id: true },
      }));
    if (booking) return null;
  }
  if (latest.fromStatus === "READY") {
    const before = await tx.tableEvent.findFirst({
      where: { tableId: table.id },
      orderBy: { createdAt: "desc" },
      skip: 1,
      select: { fromStatus: true, toStatus: true, createdAt: true },
    });
    if (
      before?.fromStatus === "DIRTY" &&
      before.toStatus === "READY" &&
      latest.createdAt.getTime() - before.createdAt.getTime() <= ONE_PRESS_MS
    ) {
      return { status: "DIRTY", forMs };
    }
  }
  return { status: latest.fromStatus, forMs };
}

/** What the table can be put back to now, or null. */
export async function stepBackOffer(tableId: string): Promise<StepBack | null> {
  return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
    const table = await tx.table.findUnique({ where: { id: tableId } });
    return table && stepBackOf(tx, table);
  });
}

/** Takes the table's latest change back. Null when there is no such table. */
export async function stepTableBack(
  tableId: string,
  to: string,
  userId?: string,
  actedVia?: ActedVia | null
): Promise<Table | null> {
  return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
    const current = await tx.table.findUnique({ where: { id: tableId } });
    if (!current) return null;
    const offer = await stepBackOf(tx, current);
    if (offer?.status !== to) throw new TableConcurrentUpdateError(tableId, to);
    const { count } = await tx.table.updateMany({
      where: { id: tableId, status: current.status },
      data: { status: offer.status },
    });
    if (count === 0) throw new TableConcurrentUpdateError(tableId, to);
    await recordTableEvent(tx, {
      tableId,
      venueId: current.venueId,
      fromStatus: current.status,
      toStatus: offer.status,
      actor: staffTableActor(userId, actedVia),
    });
    const table = await tx.table.findUnique({ where: { id: tableId } });
    return table && toTable(table);
  });
}
