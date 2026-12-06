import type { FieldDescriptor } from "@mbe/types";
import { TONIGHT_CHANGE_OPTIONS } from "./gen-field-descriptors.js";

/** A read tool's result as a read-only resource card: a title and display fields. */
export interface ReadCard {
  readonly title: string;
  readonly fields: FieldDescriptor[];
}

type CardBuilder = (output: Record<string, unknown>) => ReadCard | undefined;

const textField = (field: string, label: string, value: string): FieldDescriptor => ({
  field,
  kind: "text",
  label,
  value,
});

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** One `list_tonight_changes` entry as the words staff would say: its details, comma-separated. */
function tonightChangeDetail(entry: Record<string, unknown>): string {
  const parts = [
    typeof entry.closeAt === "string" ? entry.closeAt : undefined,
    typeof entry.covers === "number" ? String(entry.covers) : undefined,
    ...strings(entry.tables),
    typeof entry.from === "string" && typeof entry.to === "string"
      ? `${entry.from} to ${entry.to}`
      : undefined,
    typeof entry.service === "string" ? entry.service : undefined,
  ];
  const detail = parts.filter((p): p is string => p !== undefined).join(", ");
  return detail === "" ? "In force" : detail;
}

function tonightChangesCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.changes)) return undefined;
  const entries = output.changes.filter(
    (c): c is Record<string, unknown> => typeof c === "object" && c !== null
  );
  const fields = entries.map((entry, i) => {
    const change = typeof entry.change === "string" ? entry.change : "";
    const label = Object.hasOwn(TONIGHT_CHANGE_OPTIONS, change)
      ? TONIGHT_CHANGE_OPTIONS[change as keyof typeof TONIGHT_CHANGE_OPTIONS]
      : "Change";
    return textField(`change-${i}`, label, tonightChangeDetail(entry));
  });
  const undoable = output.undoable as { summary?: unknown } | null | undefined;
  if (typeof undoable?.summary === "string") {
    fields.push(textField("undoable", "Can undo", undoable.summary));
  }
  return {
    title: "Tonight's changes",
    fields:
      entries.length === 0 && fields.length === 0
        ? [textField("changes", "Tonight", "No changes in force")]
        : fields,
  };
}

const RESERVATION_STATUS_WORDS: Readonly<Record<string, string>> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  NO_SHOW: "No-show",
};

const TABLE_STATUS_WORDS: Readonly<Record<string, string>> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  DIRTY: "Needs bussing",
  READY: "Cleaned, ready to reset",
};

const records = (value: unknown): Record<string, unknown>[] | undefined =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : undefined;

const word = (words: Readonly<Record<string, string>>, status: unknown): string | undefined =>
  typeof status === "string" && Object.hasOwn(words, status) ? words[status] : undefined;

/**
 * One booking as the words staff would say. Allowlist: guest name, time, party size, status and
 * table only. Never an ID, email, phone or note.
 */
function reservationDetail(row: Record<string, unknown>): string {
  const when = typeof row.localDateTime === "string" ? row.localDateTime : row.localTime;
  const table = (row.table as { name?: unknown } | null | undefined)?.name;
  const parts = [
    typeof when === "string" ? when : undefined,
    typeof row.partySize === "number" ? `party of ${row.partySize}` : undefined,
    word(RESERVATION_STATUS_WORDS, row.status),
    typeof table === "string" ? table : undefined,
  ];
  return parts.filter((p): p is string => p !== undefined).join(", ");
}

function reservationsCard(output: Record<string, unknown>): ReadCard | undefined {
  const rows = records(output.reservations);
  if (!rows) return undefined;
  const fields = rows.map((row, i) =>
    textField(
      `reservation-${i}`,
      typeof row.guestName === "string" && row.guestName !== "" ? row.guestName : "Walk-in",
      reservationDetail(row)
    )
  );
  return {
    title: "Reservations",
    fields:
      fields.length === 0
        ? [textField("reservations", "Reservations", "No reservations found")]
        : fields,
  };
}

function tableStatusCard(output: Record<string, unknown>): ReadCard | undefined {
  const rows = records(output.tables);
  if (!rows) return undefined;
  const fields = rows.map((row, i) => {
    const parts = [
      word(TABLE_STATUS_WORDS, row.status),
      typeof row.capacity === "number" ? `seats ${row.capacity}` : undefined,
    ];
    return textField(
      `table-${i}`,
      typeof row.name === "string" ? row.name : "Table",
      parts.filter((p): p is string => p !== undefined).join(", ")
    );
  });
  return {
    title: "Table status",
    fields: fields.length === 0 ? [textField("tables", "Tables", "No tables found")] : fields,
  };
}

/** Read tools whose result renders as a resource card. A tool absent here keeps its model-composed view. */
const READ_TOOL_CARDS: Readonly<Record<string, CardBuilder>> = {
  list_tonight_changes: tonightChangesCard,
  lookup_reservation: reservationsCard,
  list_today_reservations: reservationsCard,
  get_table_status: tableStatusCard,
};

/** The read-only card for a read tool's result; undefined for an unmapped tool or a failed or malformed result. */
export function describeReadResult(toolName: string, output: unknown): ReadCard | undefined {
  if (!Object.hasOwn(READ_TOOL_CARDS, toolName)) return undefined;
  if (typeof output !== "object" || output === null) return undefined;
  if (typeof (output as { error?: unknown }).error === "string") return undefined;
  return READ_TOOL_CARDS[toolName]!(output as Record<string, unknown>);
}
