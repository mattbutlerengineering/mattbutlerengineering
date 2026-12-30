import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  NO_REPLAY,
  NO_VENUE,
  failureLog,
  resolveTable,
  type ApiClient,
  type SavedSteps,
} from "./gen-tool-support.js";
import { refusalOf } from "./gen-tool-support.js";
import { runWrite, type WriteSteps } from "./gen-write-outcome.js";

/**
 * Chat tools for the timeline's booking actions (#7925): seat a booked party,
 * mark a no-show, cancel with a reason. Each one does what the timeline's own
 * button does, and runs only after the user confirms.
 */

/** The timeline's cancel reasons (`CancelReservationDialog`). */
const CANCEL_REASONS = ["guest_cancelled", "no_show", "restaurant_cancelled", "other"] as const;
/** Bookings still waiting for their party. */
const SEATABLE_STATUSES: ReadonlySet<string> = new Set(["PENDING", "CONFIRMED"]);
/** The reservations API's page-size ceiling; a venue's tables fit in one page. */
const TABLES_LIMIT = 100;

const ALREADY_CANCELLED = {
  error: "This booking is already cancelled, so nothing was changed.",
} as const;

const PARTY_WAS_SEATED = {
  error:
    "This party is on record as seated, so nothing was changed. If they never sat down, staff can mark the no-show from the booking on the timeline, which asks them to confirm.",
} as const;

const ReservationIdSchema = z.string().min(1).describe("The reservation's ID, from a lookup");

type Reservation = Awaited<ReturnType<ApiClient["reservations"]["get"]>>;

/** The booking, when it belongs to the selected venue; the user confirmed this venue's booking. */
export async function venueReservation(
  api: ApiClient,
  venueId: string,
  reservationId: string
): Promise<{ reservation: Reservation } | { error: string }> {
  const reservation = await api.reservations.get(reservationId);
  if (reservation.venueId !== venueId) {
    return { error: "That reservation isn't at this venue. Look it up again." };
  }
  return { reservation };
}

/**
 * The table to seat a booking at, from reads alone: the named one, else the booked one.
 * An unknown or unavailable table is an error, so nothing is written for it.
 */
async function seatingTable(
  api: ApiClient,
  venueId: string,
  bookedTableId: string | null | undefined,
  tableRef: string | undefined
): Promise<{ tableId: string; tableLabel: string } | { error: string }> {
  const { data: tables } = await api.tables.list({
    venueId,
    limit: TABLES_LIMIT,
    activeOnly: true,
  });
  const chosen = tableRef ? resolveTable(tables, tableRef) : undefined;
  if (chosen && "error" in chosen) return chosen;
  const tableId = chosen?.table.id ?? bookedTableId;
  if (!tableId) {
    return { error: "This booking has no table. Ask which table to seat them at." };
  }
  const target = tables.find((t) => t.id === tableId);
  const tableLabel = target?.name ?? target?.tableNumber ?? tableId;
  // Only an AVAILABLE table can be seated: check before writing anything.
  if (target && target.status !== "AVAILABLE") {
    return {
      error: `Table ${tableLabel} is ${target.status.toLowerCase()}, so the party can't be seated there. Nothing was changed.`,
    };
  }
  return { tableId, tableLabel };
}

/** Seats one booked party: its reads, then up to three writes. */
async function seatReservation(
  api: ApiClient,
  venueId: string,
  reservationId: string,
  tableRef: string | undefined,
  steps: WriteSteps
) {
  const found = await venueReservation(api, venueId, reservationId);
  if ("error" in found) return found;
  const { reservation } = found;
  if (!SEATABLE_STATUSES.has(reservation.status)) {
    return {
      error: `This booking is ${reservation.status.toLowerCase().replace(/_/g, " ")}, so it can't be seated.`,
    };
  }
  const seating = await seatingTable(api, venueId, reservation.tableId, tableRef);
  if ("error" in seating) return seating;
  const { tableId, tableLabel } = seating;
  // The server has no CONFIRMED -> CONFIRMED edge, so only a pending booking changes
  // status; and it refuses a status change combined with a table change, so they go
  // as separate requests.
  steps.sending("lookup_reservation and get_table_status");
  let summary: string | undefined;
  let done: SavedSteps | undefined;
  if (reservation.status === "PENDING") {
    await api.reservations.update(reservationId, { status: "CONFIRMED" });
    summary = "Confirming the booking";
    done = { confirmed: true };
    steps.saved(summary, done);
  }
  // Any table of a joined booking is its own: the server seats the party at all of them, and a
  // move to one would break the join (#14593).
  const holdsTable =
    tableId === reservation.tableId || reservation.combinedTableIds?.includes(tableId);
  if (!holdsTable) {
    await api.reservations.update(reservationId, { tableId });
    const moving = summary
      ? `${summary} and moving it to ${tableLabel}`
      : `Moving it to ${tableLabel}`;
    steps.saved(moving, { ...done, table: tableLabel });
  }
  await api.tables.updateStatus(tableId, "OCCUPIED", reservationId);
  return { seated: true, table: tableLabel };
}

export function createTimelineTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId }: { readonly venueId?: string | undefined }
): ToolSet {
  return {
    seat_reservation: tool({
      description:
        "Seat a booked party that has arrived: at its booked table, or at the table staff name. Marks the table occupied. For a walk-in with no booking, use offer_form with walkIn. Requires confirmation.",
      inputSchema: z.object({
        reservationId: ReservationIdSchema,
        table: z
          .string()
          .min(1)
          .optional()
          .describe("Seat at this table instead, by its name or number; omit for the booked table"),
      }),
      execute: async ({ reservationId, table: tableRef }) =>
        runWrite(
          {
            action: "seat the party",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, reservationId }, "seat_reservation failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, reservationId, tableRef }, "seat_reservation tool called");
            return seatReservation(api, venueId, reservationId, tableRef, steps);
          }
        ),
    }),

    mark_no_show: tool({
      description: "Mark a booking as a no-show: the party never arrived. Requires confirmation.",
      inputSchema: z.object({ reservationId: ReservationIdSchema }),
      execute: async ({ reservationId }) =>
        runWrite(
          {
            action: "mark the no-show",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, reservationId }, "mark_no_show failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, reservationId }, "mark_no_show tool called");
            const found = await venueReservation(api, venueId, reservationId);
            if ("error" in found) return found;
            if (found.reservation.status === "CANCELLED") return ALREADY_CANCELLED;
            steps.sending("lookup_reservation");
            try {
              const { warning } = await api.reservations.markNoShow(reservationId);
              return { noShow: true, ...(warning ? { warning } : {}) };
            } catch (err) {
              if (refusalOf(err)?.code === "party-was-seated") return PARTY_WAS_SEATED;
              throw err;
            }
          }
        ),
    }),

    cancel_reservation: tool({
      description:
        "Cancel a reservation, with an optional reason and note when the user gives them (never ask for a reason first). Requires confirmation.",
      inputSchema: z.object({
        reservationId: z.string().optional().describe("Reservation ID to cancel"),
        guestName: z.string().optional().describe("Guest name to look up and cancel"),
        date: z.string().optional().describe("Date to narrow search"),
        reason: z
          .enum(CANCEL_REASONS)
          .optional()
          .describe("Why it is cancelled, when the user says"),
        note: z.string().max(500).optional().describe("A note on the cancellation"),
      }),
      execute: async ({ reservationId, reason, note }) =>
        runWrite(
          {
            action: "cancel the reservation",
            onError: (err) =>
              log.error({ ...failureLog(err), reservationId }, "cancel_reservation failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ reservationId, reason }, "cancel_reservation tool called");
            if (!reservationId) {
              return {
                error:
                  "Reservation ID is required to cancel. Please look up the reservation first.",
              };
            }
            const found = await venueReservation(api, venueId, reservationId);
            if ("error" in found) return found;
            if (found.reservation.status === "CANCELLED") return ALREADY_CANCELLED;
            steps.sending("lookup_reservation");
            const reservation =
              reason || note
                ? await api.reservations.cancelWithReason(reservationId, {
                    ...(reason ? { cancellationReason: reason } : {}),
                    ...(note ? { cancellationNote: note } : {}),
                  })
                : await api.reservations.cancel(reservationId, NO_REPLAY);
            return { reservation };
          }
        ),
    }),
  };
}
