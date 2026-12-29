import { partyFitsTable, type FieldOption, type Table } from "@mbe/types";
import type { ProposalContext } from "./gen-field-descriptors.js";
import { venueReservation } from "./gen-agent-timeline-tools.js";
import { askedDate, sameNightDate } from "./gen-reservation-changes.js";
import { serviceDaysOf } from "../lib/tonight.js";
import {
  localTimeIn,
  refusalOf,
  resolveTable,
  type ApiClient,
  type NamedTable,
} from "./gen-tool-support.js";

/** The reservations API's page-size ceiling; a venue's tables fit in one page. */
const TABLES_LIMIT = 100;

/** Fields that hold a table's id, per tool. */
const TABLE_ID_FIELDS: Readonly<Record<string, string>> = {
  create_reservation: "tableId",
  modify_reservation: "tableId",
  seat_walk_in: "tableId",
};
/** Fields that hold a table as staff call it (name or number), per tool. */
const TABLE_REF_FIELDS: Readonly<Record<string, string>> = {
  update_table_status: "table",
  seat_reservation: "table",
};
/**
 * Tools that act on one existing booking. Their card is withheld when `reservationId`
 * names no booking here (#11213, #11220).
 */
export const BOOKING_TOOLS: ReadonlySet<string> = new Set([
  "modify_reservation",
  "cancel_reservation",
  "seat_reservation",
  "mark_no_show",
]);

/** The API's answers for an id naming no booking: a non-admin gets 403, not 404. */
const NOT_A_BOOKING_STATUSES: ReadonlySet<number> = new Set([403, 404]);
const NOT_A_BOOKING =
  "No saved booking has that reservationId (it may be a table id), so nothing was proposed. For a saved booking, find it with lookup_reservation and use its id. A proposal the user has not confirmed is not saved, so there is nothing to cancel; to change it, call the tool that proposed it (such as create_reservation) again with the new values.";

type Booking = Awaited<ReturnType<ApiClient["reservations"]["get"]>>;

export type DescribeProposal = (
  toolName: string,
  input: unknown
) => Promise<ProposalContext | undefined>;

/** Each write tool carries the lookup its proposal card needs; the runner calls it, the model never sees it. */
export function withProposalContext<T extends Record<string, object>>(
  tools: T,
  describeProposal: DescribeProposal,
  writeTools: ReadonlySet<string>
): T {
  return Object.fromEntries(
    Object.entries(tools).map(([name, definition]) => [
      name,
      writeTools.has(name) ? { ...definition, describeProposal } : definition,
    ])
  ) as T;
}

/** The result of `lookup`, or undefined when it fails: an unlabelled proposal beats none. */
async function attempt<T>(lookup: () => Promise<T>): Promise<T | undefined> {
  try {
    return await lookup();
  } catch {
    return undefined; // the write itself checks the venue's tables and bookings again
  }
}

async function listTables(api: ApiClient, venueId: string) {
  // activeOnly: archived plans keep inactive tables that must not be offered or picked.
  return (await api.tables.list({ venueId, limit: TABLES_LIMIT, activeOnly: true })).data;
}

type PickableTable = NamedTable & Partial<Table>;

/**
 * The smallest live table the party fits, so a booking or walk-in card opens with a table
 * staff can confirm in one tap. A walk-in sits now, so the table must also be free now.
 * Tables without size data are never picked.
 */
function pickTable(
  tables: readonly PickableTable[],
  partySize: unknown,
  seatsNow: boolean
): PickableTable | undefined {
  if (typeof partySize !== "number") return undefined;
  const fits = tables.filter(
    (t) =>
      t.isActive !== false &&
      typeof t.capacity === "number" &&
      typeof t.minCovers === "number" &&
      partyFitsTable(
        { capacity: t.capacity, minCovers: t.minCovers, maxCovers: t.maxCovers ?? null },
        partySize
      ) &&
      (!seatsNow || t.status === "AVAILABLE")
  );
  return [...fits].sort((a, b) => (a.capacity ?? 0) - (b.capacity ?? 0))[0];
}

/** How staff name a table: its name, else its number. */
function tableLabel(table: NamedTable): string {
  return table.name ?? table.tableNumber ?? table.id;
}

function bookingLabel(booking: Booking, timeZone: string | undefined): string {
  const time = localTimeIn(booking.startTime, timeZone);
  return [
    booking.guestName ?? "Guest",
    `party of ${booking.partySize}`,
    ...(time ? [time] : []),
  ].join(", ");
}

/** The booking's own values, in the fields a modify proposes, in the venue's time zone. */
function bookingValues(
  booking: Booking,
  timeZone: string | undefined,
  date: string | undefined,
  movedStart?: unknown
): Record<string, unknown> {
  return {
    date,
    startTime: localTimeIn(booking.startTime, timeZone),
    endTime: keptLengthEnd(booking, movedStart) ?? localTimeIn(booking.endTime, timeZone),
    partySize: booking.partySize,
    tableId: booking.tableId,
    ...(booking.notes ? { notes: booking.notes } : {}),
  };
}

/** A moved start keeps the booking's length, so the card's end moves with it instead of staying put. */
function keptLengthEnd(booking: Booking, movedStart: unknown): string | undefined {
  const clock = typeof movedStart === "string" ? /^(\d{1,2}):(\d{2})$/.exec(movedStart) : null;
  const minutes = (Date.parse(booking.endTime) - Date.parse(booking.startTime)) / 60_000;
  if (!clock || !Number.isFinite(minutes) || minutes <= 0) return undefined;
  const total = (Number(clock[1]) * 60 + Number(clock[2]) + minutes) % 1440;
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return `${pad(total / 60)}:${pad(total % 60)}`;
}

function absentFrom(
  input: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => input[key] === undefined && value !== undefined)
  );
}

/**
 * The venue's booking with this id, or why there is none. Undefined when the lookup
 * itself failed (network, 5xx, expired token), which says nothing about the id.
 */
async function lookUpBooking(
  api: ApiClient,
  venueId: string,
  reservationId: string
): Promise<{ readonly reservation: Booking } | { readonly error: string } | undefined> {
  if (reservationId === "") return { error: NOT_A_BOOKING };
  try {
    return await venueReservation(api, venueId, reservationId);
  } catch (err) {
    const status = refusalOf(err)?.status;
    return status !== undefined && NOT_A_BOOKING_STATUSES.has(status)
      ? { error: NOT_A_BOOKING }
      : undefined;
  }
}

/**
 * Looks up what a write proposal's fields need and the model cannot know: the venue's
 * tables for a table field, and a booking's own label (and, for a modify, its current
 * values). A failed lookup yields a plainer proposal, never an error: the write is
 * still checked when it runs. An id that names no booking is different: that proposal
 * is rejected, except for the tool being confirmed, whose confirmed input is what runs.
 */
export function createProposalContext(
  api: ApiClient,
  {
    venueId,
    timeZone,
    confirmedTool,
  }: {
    readonly venueId: string | undefined;
    readonly timeZone?: string;
    readonly confirmedTool?: string;
  }
): DescribeProposal {
  return async (toolName, rawInput) => {
    const idField = TABLE_ID_FIELDS[toolName];
    const refField = TABLE_REF_FIELDS[toolName];
    const isBookingTool = BOOKING_TOOLS.has(toolName);
    if (!venueId || (!idField && !refField && !isBookingTool)) return undefined;
    const input = (typeof rawInput === "object" && rawInput !== null ? rawInput : {}) as Record<
      string,
      unknown
    >;
    const options: Record<string, readonly FieldOption[]> = {};
    let values: Record<string, unknown> = {};

    const tables = idField || refField ? await attempt(() => listTables(api, venueId)) : undefined;
    if (tables) {
      if (idField) {
        options[idField] = tables.map((t) => ({ value: t.id, label: tableLabel(t) }));
      }
      if (refField) {
        options[refField] = tables.map((t) => ({ value: tableLabel(t), label: tableLabel(t) }));
        const ref = input[refField];
        const resolved = typeof ref === "string" ? resolveTable(tables, ref) : undefined;
        if (resolved && "table" in resolved) values[refField] = tableLabel(resolved.table);
      }
    }

    if (tables && idField && toolName !== "modify_reservation" && input[idField] === undefined) {
      const picked = pickTable(tables, input["partySize"], toolName === "seat_walk_in");
      if (picked) values = { ...values, [idField]: picked.id };
    }

    // A missing id (optional on a cancel) is no booking either.
    const reservationId = typeof input["reservationId"] === "string" ? input["reservationId"] : "";
    const found = isBookingTool ? await lookUpBooking(api, venueId, reservationId) : undefined;
    if (found && "error" in found && toolName !== confirmedTool) {
      return { rejected: found.error };
    }
    if (found && "reservation" in found) {
      options["reservationId"] = [
        { value: reservationId, label: bookingLabel(found.reservation, timeZone) },
      ];
      if (toolName === "modify_reservation") {
        const { startTime } = found.reservation;
        const named = typeof input["date"] === "string" ? input["date"] : undefined;
        const moved = { ...input, date: askedDate(named, found.reservation.date) };
        const clock = typeof input["startTime"] === "string" ? input["startTime"] : undefined;
        // A new time alone keeps the booking on its own night, so the card shows that date.
        const serviceDayOf =
          clock !== undefined && moved.date === undefined
            ? await serviceDaysOf(api, venueId, timeZone)
            : () => undefined;
        const date = sameNightDate(startTime, clock, timeZone, serviceDayOf);
        values = {
          ...values,
          ...absentFrom(moved, bookingValues(found.reservation, timeZone, date, clock)),
        };
      }
    }

    return {
      ...(Object.keys(options).length > 0 ? { options } : {}),
      ...(Object.keys(values).length > 0 ? { values } : {}),
    };
  };
}
