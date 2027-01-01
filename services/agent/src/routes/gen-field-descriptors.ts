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
  /**
   * Shown only while `field` holds one of `values` in the proposal (a Tonight change's
   * Close at belongs to "close early" alone). A field with an error always shows.
   */
  readonly appliesTo?: { readonly field: string; readonly values: readonly string[] };
}

/** What the server looked up for one proposal: table lists, a booking's own label, prefilled values. */
export interface ProposalContext {
  readonly options?: Readonly<Record<string, readonly FieldOption[]>>;
  readonly values?: Readonly<Record<string, unknown>>;
  /** Why no card may be built for this call, worded for the model to act on. */
  readonly rejected?: string;
}

const CANCEL_REASON_OPTIONS = {
  guest_cancelled: "Guest cancelled",
  no_show: "No-show",
  restaurant_cancelled: "Restaurant cancelled",
  other: "Other",
} as const;

export type FieldConfigs = Readonly<Record<string, Readonly<Record<string, FieldConfig>>>>;

/** A waitlist party is named the way staff say it: guest name, and size when two share a name. */
const WAITLIST_PARTY_FIELDS: Readonly<Record<string, FieldConfig>> = {
  guestName: { label: "Guest" },
  partySize: { kind: "partySize", label: "Party size" },
};

const SCOPE_OPTIONS = { whole_venue: "Whole venue", service: "One service" } as const;
const WEEKDAY_OPTIONS = {
  Sunday: "Sunday",
  Monday: "Monday",
  Tuesday: "Tuesday",
  Wednesday: "Wednesday",
  Thursday: "Thursday",
  Friday: "Friday",
  Saturday: "Saturday",
} as const;
export const TONIGHT_CHANGE_OPTIONS = {
  pause_online: "Pause online booking",
  close_early: "Close early",
  stop_window: "Stop a time window",
  block_tables: "Block tables",
  pacing: "Cap covers per slot",
} as const;
export const VENUE_TYPE_OPTIONS = {
  fine_dining: "Fine dining",
  casual: "Casual",
  bar: "Bar",
  cafe: "Cafe",
} as const;
const HOURS_FIELDS = {
  opensAt: { kind: "time", label: "Opens" },
  lastSeating: { kind: "time", label: "Last seating" },
  closesAt: { kind: "time", label: "Closes" },
} as const;

/** Write tools whose proposals render as editable fields. A tool absent here keeps the text confirm bar. */
const WRITE_TOOL_FIELDS: FieldConfigs = {
  set_regular_hours: {
    service: { label: "Service" },
    weekdays: { kind: "days", label: "Days", options: WEEKDAY_OPTIONS },
    ...HOURS_FIELDS,
  },
  set_special_hours: {
    date: { kind: "date", label: "Date" },
    service: { label: "Service" },
    ...HOURS_FIELDS,
  },
  close_dates: {
    scope: { label: "Closing", options: SCOPE_OPTIONS },
    service: { label: "Service" },
    date: { kind: "date", label: "From" },
    endDate: { kind: "date", label: "Through" },
  },
  close_repeating_days: {
    scope: { label: "Closing", options: SCOPE_OPTIONS },
    service: { label: "Service" },
    weekdays: { kind: "days", label: "Days", options: WEEKDAY_OPTIONS },
    from: { kind: "date", label: "From" },
    to: { kind: "date", label: "Through" },
  },
  // `readAs` is the staleness token the model copies from list_closures: never shown or edited.
  reopen_closure: {
    scope: { label: "Reopening", options: SCOPE_OPTIONS },
    service: { label: "Service" },
    from: { kind: "date", label: "From" },
    to: { label: "Through" },
    tellCancelledGuests: { kind: "boolean", label: "Tell cancelled guests" },
  },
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
  change_tonight_availability: {
    change: { label: "Change", options: TONIGHT_CHANGE_OPTIONS },
    closeAt: {
      kind: "time",
      label: "Close at",
      appliesTo: { field: "change", values: ["close_early"] },
    },
    from: {
      kind: "time",
      label: "From",
      appliesTo: { field: "change", values: ["stop_window", "block_tables"] },
    },
    to: {
      kind: "time",
      label: "To",
      appliesTo: { field: "change", values: ["stop_window", "block_tables"] },
    },
    service: { label: "Service", appliesTo: { field: "change", values: ["close_early"] } },
    tables: {
      kind: "tags",
      label: "Tables",
      appliesTo: { field: "change", values: ["block_tables"] },
    },
    covers: {
      kind: "number",
      label: "Covers per slot",
      appliesTo: { field: "change", values: ["pacing"] },
    },
  },
  end_tonight_change: {
    change: { label: "Change to end", options: TONIGHT_CHANGE_OPTIONS },
    from: { kind: "time", label: "Started at" },
  },
  // The summary is the staleness token the model copies from list_tonight_changes: shown, never edited.
  undo_availability_change: { summary: { label: "Change to undo" } },
  pause_online_booking: {
    until: { label: "Paused through" },
    message: { kind: "longText", label: "Message to guests" },
  },
  resume_online_booking: {},
  pause_tables: {
    tables: { kind: "tags", label: "Tables" },
    until: { label: "Paused through" },
  },
  resume_tables: { tables: { kind: "tags", label: "Tables" } },
  update_venue_settings: {
    maxPartySize: { kind: "partySize", label: "Largest party" },
    phone: { label: "Phone for larger parties" },
    defaultReservationDuration: { kind: "number", label: "Booking length (minutes)" },
    requirePhone: { kind: "boolean", label: "Require a phone number" },
    requireEmail: { kind: "boolean", label: "Require an email" },
    confirmationEmailEnabled: { kind: "boolean", label: "Send confirmation emails" },
    reminderEmailEnabled: { kind: "boolean", label: "Send reminder emails" },
  },
  update_venue_profile: {
    name: { label: "Name" },
    type: { label: "Type", options: VENUE_TYPE_OPTIONS },
    cuisines: { kind: "tags", label: "Cuisines" },
    website: { label: "Website" },
    description: { kind: "longText", label: "Description" },
  },
  activate_floor_plan: { floorPlan: { label: "Floor plan" } },
  update_table_status: {
    table: { kind: "table", label: "Table" },
    status: {
      label: "Status",
      options: {
        AVAILABLE: "Available",
        OCCUPIED: "Seated",
        DIRTY: "Needs bussing",
        READY: "Ready",
      },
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
  add_to_waitlist: {
    guestName: { label: "Guest" },
    partySize: { kind: "partySize", label: "Party size" },
    guestPhone: { label: "Phone" },
  },
  notify_waitlist_party: WAITLIST_PARTY_FIELDS,
  remove_from_waitlist: WAITLIST_PARTY_FIELDS,
  seat_waitlist_party: { ...WAITLIST_PARTY_FIELDS, table: { label: "Table" } },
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
    const { appliesTo } = fieldConfig;
    const driver = appliesTo ? values[appliesTo.field] : undefined;
    // Unknown driver (not yet chosen): show the field rather than hide what may be needed.
    if (
      appliesTo &&
      error === undefined &&
      typeof driver === "string" &&
      !appliesTo.values.includes(driver)
    ) {
      continue;
    }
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
