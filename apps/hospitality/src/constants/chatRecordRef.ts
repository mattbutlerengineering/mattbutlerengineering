import type { ChatRecordRef, ChatRecordRefContext } from "@mattbutlerengineering/rialto";

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function fieldValue(fields: ChatRecordRefContext["fields"], name: string): string | undefined {
  const match = fields?.find((f) => f.field === name);
  return readString(match?.value);
}

const RESERVATION_TOOLS = new Set([
  "lookup_reservation",
  "create_reservation",
  "modify_reservation",
  "cancel_reservation",
  "seat_reservation",
  "mark_no_show",
  "seat_walk_in",
]);

const TABLE_TOOLS = new Set(["get_table_status", "update_table_status", "approve_autopilot_move"]);

/**
 * Extracts a `{ kind, id }` reference from a `ResourceCard` or `ProposalCard` so hovering or
 * focusing it highlights the matching reservation block or floor-plan table on screen.
 */
export function resolveChatRecordRef({
  toolName,
  toolInput,
  fields,
}: ChatRecordRefContext): ChatRecordRef | undefined {
  const reservationId =
    readString(toolInput?.reservationId) ??
    fieldValue(fields, "reservationId") ??
    (RESERVATION_TOOLS.has(toolName)
      ? (readString(toolInput?.id) ?? fieldValue(fields, "id"))
      : undefined);
  if (reservationId) {
    return { kind: "reservation", id: reservationId };
  }

  const tableId =
    readString(toolInput?.tableId) ??
    fieldValue(fields, "tableId") ??
    (TABLE_TOOLS.has(toolName)
      ? (readString(toolInput?.id) ?? fieldValue(fields, "id"))
      : undefined);
  if (tableId) {
    return { kind: "table", id: tableId };
  }

  return undefined;
}
