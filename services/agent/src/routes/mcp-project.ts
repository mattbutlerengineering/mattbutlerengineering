/**
 * MCP-only result projection (ADR-052 R3, R4, #11866). The venue tools are shared
 * with the in-app chat, which keeps the full result; only what an external
 * client's model receives is cut down here.
 */

const NOTES_MAX_CHARS = 200;

const RESERVATION_LIST_TOOLS: ReadonlySet<string> = new Set([
  "lookup_reservation",
  "list_today_reservations",
]);

/**
 * Rows an MCP client receives. The chat's lookup asks for up to 100, which is
 * about 45,000 characters here, over the 40,000 target; 50 stays well under it.
 */
const MAX_ROWS = 50;

const KEPT_FIELDS = [
  "id",
  "date",
  "startTime",
  "endTime",
  // The venue-local times the chat adds so the model states the right time, not the UTC one.
  "localTime",
  "localDateTime",
  "partySize",
  "status",
  "guestName",
  "guestId",
  "occasion",
  "seatingPreference",
  "tableId",
] as const;

function projectReservation(row: unknown): Record<string, unknown> {
  const source = (row ?? {}) as Record<string, unknown>;
  const kept = Object.fromEntries(
    KEPT_FIELDS.filter((key) => key in source).map((key) => [key, source[key]])
  );
  const table = source.table as { name?: unknown } | null | undefined;
  return {
    ...kept,
    ...(table && typeof table === "object" && "name" in table
      ? { table: { name: table.name } }
      : {}),
    ...(typeof source.notes === "string" ? { notes: source.notes.slice(0, NOTES_MAX_CHARS) } : {}),
  };
}

/** The result `tool` should send over MCP; anything that is not a reservation list is returned as is. */
export function projectMcpResult(tool: string, result: unknown): unknown {
  const reservations = (result as { reservations?: unknown } | null)?.reservations;
  if (!RESERVATION_LIST_TOOLS.has(tool) || !Array.isArray(reservations)) return result;
  const shown = reservations.slice(0, MAX_ROWS).map(projectReservation);
  return {
    reservations: shown,
    count: shown.length,
    // A full page may have more behind it, so say so rather than imply it is complete.
    ...(reservations.length >= MAX_ROWS
      ? {
          truncated: true,
          note: "More reservations may exist than are shown; narrow the date or the status.",
        }
      : {}),
  };
}
