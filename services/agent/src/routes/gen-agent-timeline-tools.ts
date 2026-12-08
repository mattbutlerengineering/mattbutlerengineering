import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  NO_REPLAY,
  NO_VENUE,
  failureLog,
  notExecuted,
  resolveTable,
  saveUnsure,
  writeFailure,
  type ApiClient,
  type SavedSteps,
} from "./gen-tool-support.js";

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

export function createTimelineTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId }: { readonly venueId?: string | undefined }
): ToolSet {
  return {
    seat_reservation: tool({
      description:
        "Seat a booked party that has arrived: at its booked table, or at the table staff name. Marks the table occupied, as the timeline's Seat button does. For a walk-in with no booking, use seat_walk_in. Requires confirmation.",
      inputSchema: z.object({
        reservationId: ReservationIdSchema,
        table: z
          .string()
          .min(1)
          .optional()
          .describe("Seat at this table instead, by its name or number; omit for the booked table"),
      }),
      execute: async ({ reservationId, table: tableRef }) => {
        if (!venueId) return notExecuted(NO_VENUE);
        log.info({ venueId, reservationId, tableRef }, "seat_reservation tool called");
        let saved: string | undefined;
        let savedSteps: SavedSteps | undefined;
        let unsure: string | undefined;
        try {
          const found = await venueReservation(api, venueId, reservationId);
          if ("error" in found) return notExecuted(found);
          const { reservation } = found;
          if (!SEATABLE_STATUSES.has(reservation.status)) {
            return notExecuted({
              error: `This booking is ${reservation.status.toLowerCase().replace(/_/g, " ")}, so it can't be seated.`,
            });
          }
          const { data: tables } = await api.tables.list({
            venueId,
            limit: TABLES_LIMIT,
            activeOnly: true,
          });
          const chosen = tableRef ? resolveTable(tables, tableRef) : undefined;
          if (chosen && "error" in chosen) return notExecuted(chosen);
          const tableId = chosen?.table.id ?? reservation.tableId;
          if (!tableId) {
            return notExecuted({
              error: "This booking has no table. Ask which table to seat them at.",
            });
          }
          const target = tables.find((t) => t.id === tableId);
          const tableLabel = target?.name ?? target?.tableNumber ?? tableId;
          // Only an AVAILABLE table can be seated: check before writing anything.
          if (target && target.status !== "AVAILABLE") {
            return notExecuted({
              error: `Table ${tableLabel} is ${target.status.toLowerCase()}, so the party can't be seated there. Nothing was changed.`,
            });
          }
          // The server has no CONFIRMED -> CONFIRMED edge, so only a pending booking changes
          // status; and it refuses a status change combined with a table change, so they go
          // as separate requests.
          unsure = saveUnsure("lookup_reservation and get_table_status");
          if (reservation.status === "PENDING") {
            await api.reservations.update(reservationId, { status: "CONFIRMED" });
            saved = "Confirming the booking";
            savedSteps = { confirmed: true };
          }
          if (tableId !== reservation.tableId) {
            await api.reservations.update(reservationId, { tableId });
            saved = saved
              ? `${saved} and moving it to ${tableLabel}`
              : `Moving it to ${tableLabel}`;
            savedSteps = { ...savedSteps, table: tableLabel };
          }
          await api.tables.updateStatus(tableId, "OCCUPIED");
          return { seated: true, table: tableLabel };
        } catch (err) {
          log.error({ ...failureLog(err), venueId, reservationId }, "seat_reservation failed");
          return writeFailure(err, { action: "seat the party", unsure, saved, savedSteps });
        }
      },
    }),

    mark_no_show: tool({
      description: "Mark a booking as a no-show: the party never arrived. Requires confirmation.",
      inputSchema: z.object({ reservationId: ReservationIdSchema }),
      execute: async ({ reservationId }) => {
        if (!venueId) return notExecuted(NO_VENUE);
        log.info({ venueId, reservationId }, "mark_no_show tool called");
        let unsure: string | undefined;
        try {
          const found = await venueReservation(api, venueId, reservationId);
          if ("error" in found) return notExecuted(found);
          if (found.reservation.status === "CANCELLED") return notExecuted(ALREADY_CANCELLED);
          unsure = saveUnsure("lookup_reservation");
          const { warning } = await api.reservations.markNoShow(reservationId);
          return { noShow: true, ...(warning ? { warning } : {}) };
        } catch (err) {
          log.error({ ...failureLog(err), venueId, reservationId }, "mark_no_show failed");
          return writeFailure(err, { action: "mark the no-show", unsure });
        }
      },
    }),

    cancel_reservation: tool({
      description:
        "Cancel a reservation, with the reason and a note when the user gives them. Requires confirmation.",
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
      execute: async ({ reservationId, reason, note }) => {
        if (!venueId) return notExecuted(NO_VENUE);
        log.info({ reservationId, reason }, "cancel_reservation tool called");
        try {
          if (!reservationId) {
            return notExecuted({
              error: "Reservation ID is required to cancel. Please look up the reservation first.",
            });
          }
          const found = await venueReservation(api, venueId, reservationId);
          if ("error" in found) return notExecuted(found);
          if (found.reservation.status === "CANCELLED") return notExecuted(ALREADY_CANCELLED);
          const reservation =
            reason || note
              ? await api.reservations.cancelWithReason(reservationId, {
                  ...(reason ? { cancellationReason: reason } : {}),
                  ...(note ? { cancellationNote: note } : {}),
                })
              : await api.reservations.cancel(reservationId, NO_REPLAY);
          return { reservation };
        } catch (err) {
          log.error({ ...failureLog(err), reservationId }, "cancel_reservation failed");
          // The write is the tool's first call, so any failure may have saved.
          return writeFailure(err, {
            action: "cancel the reservation",
            unsure: saveUnsure("lookup_reservation"),
          });
        }
      },
    }),
  };
}
