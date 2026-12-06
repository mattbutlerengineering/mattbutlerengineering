import type { z } from "zod";
import type { FieldDescriptor, FieldKind, FieldOption } from "@mbe/types";

/** Per-field overrides for one write tool; a field not listed here is not offered for editing. */
export interface FieldConfig {
  readonly kind?: FieldKind;
  readonly label: string;
  /** value → label; makes the field a `select` unless `kind` says otherwise. */
  readonly options?: Readonly<Record<string, string>>;
}

export type FieldConfigs = Readonly<Record<string, Readonly<Record<string, FieldConfig>>>>;

/** Write tools whose proposals render as editable fields. A tool absent here keeps the text confirm bar. */
const WRITE_TOOL_FIELDS: FieldConfigs = {
  create_reservation: {
    guestName: { label: "Guest" },
    date: { kind: "date", label: "Date" },
    startTime: { kind: "time", label: "Start" },
    endTime: { kind: "time", label: "End" },
    partySize: { kind: "partySize", label: "Party size" },
    tableId: { kind: "table", label: "Table" },
    notes: { kind: "longText", label: "Notes" },
  },
  update_table_status: {
    table: { label: "Table" },
    status: {
      label: "Status",
      options: { AVAILABLE: "Available", OCCUPIED: "Occupied", DIRTY: "Dirty", READY: "Ready" },
    },
  },
  add_guest: {
    name: { label: "Name" },
    phone: { label: "Phone" },
    email: { label: "Email" },
    dietaryRestrictions: { kind: "tags", label: "Dietary restrictions" },
  },
  update_guest: {
    guest: { label: "Guest" },
    name: { label: "Name" },
    phone: { label: "Phone" },
    email: { label: "Email" },
    addTags: { kind: "tags", label: "Add tags" },
    removeTags: { kind: "tags", label: "Remove tags" },
    dietaryRestrictions: { kind: "tags", label: "Dietary restrictions" },
    notes: { kind: "longText", label: "Notes" },
  },
  add_guest_note: {
    guest: { label: "Guest" },
    text: { kind: "longText", label: "Note" },
  },
  send_win_back: { guest: { label: "Guest" } },
};

function inferKind(fieldSchema: unknown): FieldKind {
  let def = (fieldSchema as { def?: { type?: string; innerType?: unknown } }).def;
  while (def?.type === "optional" || def?.type === "nullable") {
    def = (def.innerType as { def?: typeof def }).def;
  }
  if (def?.type === "number") return "number";
  if (def?.type === "boolean") return "boolean";
  if (def?.type === "enum") return "select";
  return "text";
}

/**
 * Typed field descriptors for a write tool's proposal, derived from its Zod input
 * schema. Only configured fields appear, and `venueId` never does: it is pinned
 * server-side, never edited. Undefined when the tool is not configured.
 */
export function describeFields(
  toolName: string,
  schema: unknown,
  input: unknown,
  configs: FieldConfigs = WRITE_TOOL_FIELDS,
  errors: Readonly<Record<string, string>> = {}
): FieldDescriptor[] | undefined {
  const config = configs[toolName];
  const shape = (schema as { shape?: Record<string, unknown> } | undefined)?.shape;
  if (!config || !shape) return undefined;
  const values = (typeof input === "object" && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const fields: FieldDescriptor[] = [];
  for (const [field, fieldConfig] of Object.entries(config)) {
    if (field === "venueId" || !(field in shape)) continue;
    const options: FieldOption[] | undefined = fieldConfig.options
      ? Object.entries(fieldConfig.options).map(([value, label]) => ({ value, label }))
      : undefined;
    const error = errors[field];
    fields.push({
      field,
      kind: fieldConfig.kind ?? (options ? "select" : inferKind(shape[field])),
      label: fieldConfig.label,
      value: values[field],
      ...(options ? { options } : {}),
      ...(error !== undefined ? { error } : {}),
    });
  }
  return fields;
}

/** The first message per top-level field of a failed parse; nested issues land on their root field. */
export function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field !== "" && !(field in errors)) errors[field] = issue.message;
  }
  return errors;
}
