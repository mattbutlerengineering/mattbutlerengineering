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

const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];

const plainStatus = (status: unknown): string | undefined =>
  typeof status === "string" ? status.toLowerCase().replaceAll("_", " ") : undefined;

/** `reservations` as one row per booking: guest, then time, party, status and table. Never contact details or notes. */
function reservationsCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.reservations)) return undefined;
  const fields = objects(output.reservations).map((r, i) => {
    const table = r.table as { name?: unknown } | null | undefined;
    const parts = [
      typeof r.localTime === "string" ? r.localTime : undefined,
      typeof r.partySize === "number" ? `party of ${r.partySize}` : undefined,
      plainStatus(r.status),
      typeof table?.name === "string" ? table.name : undefined,
    ];
    const guest = typeof r.guestName === "string" && r.guestName !== "" ? r.guestName : "Walk-in";
    return textField(`reservation-${i}`, guest, parts.filter((p) => p !== undefined).join(", "));
  });
  return {
    title: "Reservations",
    fields:
      fields.length === 0 ? [textField("reservations", "Reservations", "None found")] : fields,
  };
}

const TABLE_STATUS_WORDS: Readonly<Record<string, string>> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  DIRTY: "Needs bussing",
  READY: "Cleaned, ready to reset",
};

/** `tables` as one row per table: its status in staff words and its seats. */
function tablesCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.tables)) return undefined;
  const fields = objects(output.tables).map((t, i) => {
    const status = typeof t.status === "string" ? t.status : "";
    const parts = [
      Object.hasOwn(TABLE_STATUS_WORDS, status) ? TABLE_STATUS_WORDS[status] : undefined,
      typeof t.capacity === "number" ? `seats ${t.capacity}` : undefined,
    ];
    const name = typeof t.name === "string" ? t.name : "Table";
    return textField(`table-${i}`, name, parts.filter((p) => p !== undefined).join(", "));
  });
  return {
    title: "Tables",
    fields: fields.length === 0 ? [textField("tables", "Tables", "None found")] : fields,
  };
}

/** Read tools whose result renders as a resource card. A tool absent here keeps its model-composed view. */
const READ_TOOL_CARDS: Readonly<Record<string, CardBuilder>> = {
  list_tonight_changes: tonightChangesCard,
  list_today_reservations: reservationsCard,
  lookup_reservation: reservationsCard,
  get_table_status: tablesCard,
};

/** The read-only card for a read tool's result; undefined for an unmapped tool or a failed or malformed result. */
export function describeReadResult(toolName: string, output: unknown): ReadCard | undefined {
  if (!Object.hasOwn(READ_TOOL_CARDS, toolName)) return undefined;
  if (typeof output !== "object" || output === null) return undefined;
  if (typeof (output as { error?: unknown }).error === "string") return undefined;
  return READ_TOOL_CARDS[toolName]!(output as Record<string, unknown>);
}
