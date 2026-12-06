import type { z } from "zod";
import type { FieldDescriptor, FieldKind, FieldOption } from "@mbe/types";

/** Per-field overrides for one write tool; a field not listed here is not offered for editing. */
export interface FieldConfig {
  readonly kind?: FieldKind;
  readonly label: string;
  /** value → label; makes the field a `select` unless `kind` says otherwise. */
  readonly options?: Readonly<Record<string, string>>;
  /** A value the user cannot meaningfully change (a record id): shown as a select holding only itself. */
  readonly fixed?: boolean;
}

/** What the server looked up for one proposal: table lists, a booking's own label, prefilled values. */
export interface ProposalContext {
  readonly options?: Readonly<Record<string, readonly FieldOption[]>>;
  readonly values?: Readonly<Record<string, unknown>>;
}

const CANCEL_REASON_OPTIONS = {
  guest_cancelled: "Guest cancelled",
  no_show: "No-show",
  restaurant_cancelled: "Restaurant cancelled",
  other: "Other",
} as const;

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
  modify_reservation: {
    reservationId: { label: "Booking", fixed: true },
    date: { kind: "date", label: "Date" },
    startTime: { kind: "time", label: "Start" },
    endTime: { kind: "time", label: "End" },
    partySize: { kind: "partySize", label: "Party size" },
    tableId: { kind: "table", label: "Table" },
    notes: { kind: "longText", label: "Notes" },
  },
  cancel_reservation: {
    reservationId: { label: "Booking", fixed: true },
    reason: { label: "Reason", options: CANCEL_REASON_OPTIONS },
    note: { kind: "longText", label: "Note" },
  },
  seat_reservation: {
    reservationId: { label: "Booking", fixed: true },
    table: { kind: "table", label: "Table" },
  },
  mark_no_show: {
    reservationId: { label: "Booking", fixed: true },
  },
  seat_walk_in: {
    partySize: { kind: "partySize", label: "Party size" },
    tableId: { kind: "table", label: "Table" },
    guestName: { label: "Guest" },
  },
  approve_autopilot_move: {
    party: { label: "Party", fixed: true },
    to: { label: "Move to", fixed: true },
  },
  update_table_status: {
    table: { kind: "table", label: "Table" },
    status: {
      label: "Status",
      options: { AVAILABLE: "Available", OCCUPIED: "Occupied", DIRTY: "Dirty", READY: "Ready" },
    },
  },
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

function optionsOf(
  config: FieldConfig,
  value: unknown,
  looked: readonly FieldOption[] | undefined
): FieldOption[] | undefined {
  if (looked) return [...looked];
  if (config.options) {
    return Object.entries(config.options).map(([optionValue, label]) => ({
      value: optionValue,
      label,
    }));
  }
  return config.fixed && typeof value === "string" && value !== ""
    ? [{ value, label: value }]
    : undefined;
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
  errors: Readonly<Record<string, string>> = {},
  context: ProposalContext = {}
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
    const value = context.values && field in context.values ? context.values[field] : values[field];
    const options = optionsOf(fieldConfig, value, context.options?.[field]);
    const error = errors[field];
    fields.push({
      field,
      kind: fieldConfig.kind ?? (options ? "select" : inferKind(shape[field])),
      label: fieldConfig.label,
      value,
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
