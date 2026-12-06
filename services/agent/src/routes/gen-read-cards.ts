import type { FieldDescriptor } from "@mbe/types";
import { TONIGHT_CHANGE_OPTIONS, VENUE_TYPE_OPTIONS } from "./gen-field-descriptors.js";

/** A read tool's result as a read-only resource card: a title and display fields. */
export interface ReadCard {
  readonly title: string;
  readonly fields: FieldDescriptor[];
}

type CardBuilder = (output: Record<string, unknown>) => ReadCard | undefined;

/** Longest label or value on a card; a longer one is cut with an ellipsis so the field list stays readable at 375px. */
const MAX_TEXT = 200;
/** Most rows a list card shows; the rest are counted in one closing row. */
const MAX_ROWS = 10;

const clip = (text: string): string =>
  text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT - 1)}…`;

const textField = (field: string, label: string, value: string): FieldDescriptor => ({
  field,
  kind: "text",
  label: clip(label),
  value: clip(value),
});

const records = (value: unknown): Record<string, unknown>[] | undefined =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const joined = (parts: readonly (string | undefined)[]): string =>
  parts.filter((p): p is string => p !== undefined).join(", ");

/** A list card: one row per entry up to `MAX_ROWS`, a closing row for the rest, a "none" row when empty. */
function listCard(
  title: string,
  entries: readonly Record<string, unknown>[],
  row: (entry: Record<string, unknown>, i: number) => FieldDescriptor,
  none: FieldDescriptor,
  hidden: (n: number) => string
): ReadCard {
  if (entries.length === 0) return { title, fields: [none] };
  const fields = entries.slice(0, MAX_ROWS).map(row);
  const extra = entries.length - MAX_ROWS;
  if (extra > 0) fields.push(textField("more", "More", hidden(extra)));
  return { title, fields };
}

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
  const entries = records(output.changes);
  if (!entries) return undefined;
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

function waitlistCard(output: Record<string, unknown>): ReadCard | undefined {
  const parties = records(output.parties);
  if (!parties) return undefined;
  return listCard(
    "Waitlist",
    parties,
    (p, i) => {
      const wait = num(p.quotedWaitMinutes);
      const joinedAt = str(p.joinedAt);
      const size = num(p.partySize);
      const detail = joined([
        size === undefined ? undefined : `Party of ${size}`,
        p.status === "notified"
          ? "table ready"
          : wait === undefined
            ? undefined
            : `about ${wait} min`,
        joinedAt === undefined ? undefined : `joined ${joinedAt}`,
      ]);
      return textField(`party-${i}`, str(p.guestName) ?? "Guest", detail || "Waiting");
    },
    textField("parties", "Waitlist", "Nobody is waiting"),
    (n) => `${n} more not shown`
  );
}

/** At most this many guests show on a guest card, as the prompt always asked of the model. */
const MAX_GUESTS = 5;

/** Name, visits, risk and tags only: email, phone, notes and spend never reach a card. */
function guestSearchCard(output: Record<string, unknown>): ReadCard | undefined {
  const guests = records(output.guests);
  if (!guests) return undefined;
  if (guests.length === 0) {
    return { title: "Guests", fields: [textField("guests", "Guests", "No guests matched")] };
  }
  const fields = guests.slice(0, MAX_GUESTS).map((g, i) => {
    const visits = num(g.visitCount);
    return textField(
      `guest-${i}`,
      str(g.name) ?? "Guest",
      joined([
        visits === undefined ? undefined : plural(visits, "visit"),
        str(g.riskScore),
        ...strings(g.tags),
      ]) || "No details"
    );
  });
  if (guests.length > MAX_GUESTS) {
    fields.push(textField("more", "More", `${guests.length - MAX_GUESTS} more matched`));
  }
  return { title: "Guests", fields };
}

function lapsingGuestsCard(output: Record<string, unknown>): ReadCard | undefined {
  const guests = records(output.guests);
  if (!guests) return undefined;
  return listCard(
    "Lapsing guests",
    guests,
    (g, i) => {
      const since = num(g.daysSinceLastVisit);
      const overdue = num(g.daysOverdue);
      const detail = joined([
        since === undefined ? undefined : `Last visit ${plural(since, "day")} ago`,
        overdue === undefined ? undefined : `${plural(overdue, "day")} overdue`,
        str(g.lastWinBackAt) ? "win-back sent" : undefined,
      ]);
      return textField(`guest-${i}`, str(g.name) ?? "Guest", detail || "Lapsing");
    },
    textField("guests", "Lapsing guests", "No lapsing guests"),
    (n) => `${n} more not shown`
  );
}

const DEPOSIT_STATUS: Readonly<Record<string, string>> = {
  pending: "Pending",
  held: "Held",
  applied: "Applied to the bill",
  refunded: "Refunded",
  partial_refunded: "Partly refunded",
  forfeited: "Forfeited",
  uncollectable: "Could not be collected",
};

/** Status and amount only: no payment or card detail leaves the tool. */
function depositCard(output: Record<string, unknown>): ReadCard | undefined {
  if (output.hasDeposit === false) {
    return { title: "Deposit", fields: [textField("status", "Deposit", "No deposit")] };
  }
  const status = typeof output.status === "string" ? output.status : "";
  if (!Object.hasOwn(DEPOSIT_STATUS, status)) return undefined;
  const fields = [textField("status", "Status", DEPOSIT_STATUS[status]!)];
  const cents = num(output.amountCents);
  const currency = str(output.currency);
  if (cents !== undefined && currency !== undefined) {
    fields.push(
      textField("amount", "Amount", `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`)
    );
  }
  const refund = num(output.refundAmountCents);
  if (refund !== undefined && currency !== undefined) {
    // A refunded status already says it went back; a forfeited one is money still owed.
    const label =
      status === "refunded" || status === "partial_refunded" ? "Refund" : "Owed back to guest";
    fields.push(
      textField("refund", label, `${(refund / 100).toFixed(2)} ${currency.toUpperCase()}`)
    );
  }
  return { title: "Deposit", fields };
}

type SettingFormat = (value: unknown) => string | undefined;

const yesNo: SettingFormat = (v) => (typeof v === "boolean" ? (v ? "Yes" : "No") : undefined);
const onOff: SettingFormat = (v) => (typeof v === "boolean" ? (v ? "On" : "Off") : undefined);
const count: SettingFormat = (v) => (num(v) === undefined ? undefined : String(v));
const minutes: SettingFormat = (v) => (num(v) === undefined ? undefined : `${v} min`);
const list: SettingFormat = (v) => {
  const items = strings(v);
  return items.length === 0 ? undefined : items.join(", ");
};

const venueType: SettingFormat = (v) => {
  const type = str(v);
  if (type === undefined) return undefined;
  return Object.hasOwn(VENUE_TYPE_OPTIONS, type)
    ? VENUE_TYPE_OPTIONS[type as keyof typeof VENUE_TYPE_OPTIONS]
    : type;
};

/** Each booking setting and profile value the read returns, in the words staff use. An unset one is skipped. */
const VENUE_SETTING_ROWS: readonly (readonly [
  "settings" | "profile",
  string,
  string,
  SettingFormat,
])[] = [
  ["settings", "maxPartySize", "Largest party", count],
  ["settings", "phone", "Phone for large parties", str],
  ["settings", "defaultReservationDuration", "Booking length", minutes],
  ["settings", "requirePhone", "Phone required", yesNo],
  ["settings", "requireEmail", "Email required", yesNo],
  ["settings", "confirmationEmailEnabled", "Confirmation emails", onOff],
  ["settings", "reminderEmailEnabled", "Reminder emails", onOff],
  ["profile", "type", "Type", venueType],
  ["profile", "cuisines", "Cuisines", list],
  ["profile", "website", "Website", str],
  ["profile", "description", "Description", str],
];

const bag = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function venueSettingsCard(output: Record<string, unknown>): ReadCard | undefined {
  const name = str(output.name);
  if (name === undefined || typeof output.settings !== "object" || output.settings === null) {
    return undefined;
  }
  const sources = { settings: bag(output.settings), profile: bag(output.profile) };
  const fields = [textField("name", "Name", name)];
  for (const [source, key, label, format] of VENUE_SETTING_ROWS) {
    const value = format(sources[source][key]);
    if (value !== undefined) fields.push(textField(key, label, value));
  }
  return { title: "Venue settings", fields };
}

function floorPlansCard(output: Record<string, unknown>): ReadCard | undefined {
  const plans = records(output.floorPlans);
  if (!plans) return undefined;
  return listCard(
    "Floor plans",
    plans,
    (p, i) => {
      const tables = num(p.tables);
      const seats = num(p.capacity);
      const detail = joined([
        p.active === true ? "Active" : undefined,
        tables === undefined ? undefined : plural(tables, "table"),
        seats === undefined ? undefined : plural(seats, "seat"),
      ]);
      return textField(`plan-${i}`, str(p.name) ?? "Floor plan", detail || "No tables");
    },
    textField("plans", "Floor plans", "No floor plans yet"),
    (n) => `${n} more not shown`
  );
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
  list_waitlist: waitlistCard,
  search_guests: guestSearchCard,
  list_lapsing_guests: lapsingGuestsCard,
  get_deposit_status: depositCard,
  get_venue_settings: venueSettingsCard,
  list_floor_plans: floorPlansCard,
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
