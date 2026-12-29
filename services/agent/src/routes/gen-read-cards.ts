import type { FieldDescriptor } from "@mbe/types";
import { TONIGHT_CHANGE_OPTIONS, VENUE_TYPE_OPTIONS } from "./gen-field-descriptors.js";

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

const NOT_SET = "Not set";

/** A venue setting or profile value in staff words; an unset value reads "Not set". */
function settingValue(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string" && value !== "") {
    return Object.hasOwn(VENUE_TYPE_OPTIONS, value)
      ? VENUE_TYPE_OPTIONS[value as keyof typeof VENUE_TYPE_OPTIONS]
      : value;
  }
  if (Array.isArray(value) && strings(value).length > 0) return strings(value).join(", ");
  return NOT_SET;
}

/** The get_venue_settings keys in display order, with the staff label the write cards use. */
const VENUE_SETTING_LABELS: readonly (readonly [string, string])[] = [
  ["maxPartySize", "Largest party"],
  ["phone", "Phone for larger parties"],
  ["defaultReservationDuration", "Booking length (minutes)"],
  ["requirePhone", "Require a phone number"],
  ["requireEmail", "Require an email"],
  ["confirmationEmailEnabled", "Send confirmation emails"],
  ["reminderEmailEnabled", "Send reminder emails"],
];
const VENUE_PROFILE_LABELS: readonly (readonly [string, string])[] = [
  ["type", "Type"],
  ["cuisines", "Cuisines"],
  ["website", "Website"],
  ["description", "Description"],
];

const bag = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function venueSettingsCard(output: Record<string, unknown>): ReadCard | undefined {
  if (typeof output.name !== "string" || typeof output.settings !== "object") return undefined;
  const settings = bag(output.settings);
  const profile = bag(output.profile);
  return {
    title: "Venue settings",
    fields: [
      textField("name", "Name", output.name),
      ...VENUE_SETTING_LABELS.map(([key, label]) =>
        textField(key, label, settingValue(settings[key]))
      ),
      ...VENUE_PROFILE_LABELS.map(([key, label]) =>
        textField(key, label, settingValue(profile[key]))
      ),
    ],
  };
}

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function floorPlansCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.floorPlans)) return undefined;
  const plans = output.floorPlans.filter(
    (p): p is Record<string, unknown> => typeof p === "object" && p !== null
  );
  const fields =
    plans.length === 0
      ? [textField("floorPlans", "Floor plans", "No floor plans")]
      : plans.map((p, i) => {
          const tables = typeof p.tables === "number" ? p.tables : 0;
          const seats = typeof p.capacity === "number" ? p.capacity : 0;
          const detail = [
            p.active === true ? "Active" : "",
            countOf(tables, "table", "tables"),
            countOf(seats, "seat", "seats"),
          ].filter((part) => part !== "");
          return textField(`plan-${i}`, String(p.name ?? "Floor plan"), detail.join(", "));
        });
  return { title: "Floor plans", fields };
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

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Guests shown on one card; the rest are counted, not listed. */
const GUEST_CARD_LIMIT = 5;

/** One line per guest from only the fields chat may show: never email, phone, notes or spend. */
function guestsCard(
  title: string,
  records_: Record<string, unknown>[],
  detail: (g: Record<string, unknown>) => string
): ReadCard {
  if (records_.length === 0) {
    return { title, fields: [textField("guests", title, "No guest matched")] };
  }
  const fields = records_
    .slice(0, GUEST_CARD_LIMIT)
    .map((g, i) => textField(`guest-${i}`, String(g.name ?? "Guest"), detail(g)));
  const more = records_.length - GUEST_CARD_LIMIT;
  if (more > 0) fields.push(textField("more", "More", `${more} more matched`));
  return { title, fields };
}

function searchGuestsCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.guests)) return undefined;
  return guestsCard("Guests", records(output.guests) ?? [], (g) => {
    const visits = typeof g.visitCount === "number" ? g.visitCount : 0;
    const risk =
      typeof g.riskScore === "string" || typeof g.riskScore === "number"
        ? `risk ${g.riskScore}`
        : undefined;
    return [plural(visits, "visit", "visits"), risk, ...strings(g.tags)]
      .filter((p): p is string => p !== undefined)
      .join(", ");
  });
}

function lapsingGuestsCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.guests)) return undefined;
  const card = guestsCard("Lapsing guests", records(output.guests) ?? [], (g) => {
    const parts = [
      typeof g.daysOverdue === "number" ? `${plural(g.daysOverdue, "day", "days")} overdue` : "",
      typeof g.daysSinceLastVisit === "number"
        ? `last visit ${plural(g.daysSinceLastVisit, "day", "days")} ago`
        : "",
      g.lastWinBackAt ? "win-back sent" : "",
    ];
    return parts.filter((p) => p !== "").join(", ");
  });
  return card.fields[0]?.field === "guests"
    ? { title: card.title, fields: [textField("guests", "Guests", "No lapsing guests")] }
    : card;
}

const DEPOSIT_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: "Pending",
  held: "Held",
  applied: "Applied",
  refunded: "Released",
  partial_refunded: "Partially refunded",
  forfeited: "Forfeited",
  uncollectable: "Uncollectable",
};

function money(cents: number, currency: unknown): string {
  try {
    const format = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: typeof currency === "string" ? currency.toUpperCase() : "USD",
    });
    // `cents` are the currency's minor units: whole yen for JPY.
    return format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
  } catch {
    return `${(cents / 100).toFixed(2)} ${String(currency)}`;
  }
}

function depositCard(output: Record<string, unknown>): ReadCard | undefined {
  if (output.hasDeposit === false) {
    return { title: "Deposit", fields: [textField("deposit", "Deposit", "No deposit")] };
  }
  if (output.hasDeposit !== true || typeof output.status !== "string") return undefined;
  const fields = [
    textField(
      "status",
      "Status",
      typeof output.upgradeFeeChargedCents === "number"
        ? "Only the table upgrade fee was charged"
        : Object.hasOwn(DEPOSIT_STATUS_LABELS, output.status)
          ? DEPOSIT_STATUS_LABELS[output.status]!
          : output.status
    ),
  ];
  if (typeof output.amountCents === "number") {
    fields.push(textField("amount", "Amount", money(output.amountCents, output.currency)));
  }
  if (typeof output.upgradeFeeChargedCents === "number") {
    fields.push(
      textField("charged", "Charged", money(output.upgradeFeeChargedCents, output.currency))
    );
  }
  if (typeof output.refundAmountCents === "number") {
    fields.push(
      textField(
        "refund",
        // A refunded status already says it is going back; "Owed back" would read as still unpaid.
        output.status === "refunded" || output.status === "partial_refunded"
          ? "Refund"
          : "Owed back to guest",
        money(output.refundAmountCents, output.currency)
      )
    );
  }
  return { title: "Deposit", fields };
}

/** Waiting parties shown on one card; the rest are counted, not listed. */
const WAITLIST_CARD_LIMIT = 10;

/** One party as staff would say it. Allowlist: name, size, wait, joined time; never a phone number. */
function waitlistDetail(p: Record<string, unknown>): string {
  const parts = [
    typeof p.partySize === "number" ? `Party of ${p.partySize}` : undefined,
    p.status === "notified"
      ? "table ready"
      : typeof p.quotedWaitMinutes === "number"
        ? `about ${p.quotedWaitMinutes} min`
        : undefined,
    typeof p.joinedAt === "string" ? `joined ${p.joinedAt}` : undefined,
  ];
  return parts.filter((part): part is string => part !== undefined).join(", ") || "Waiting";
}

function waitlistCard(output: Record<string, unknown>): ReadCard | undefined {
  const parties = records(output.parties);
  if (!parties) return undefined;
  if (parties.length === 0) {
    return {
      title: "Waitlist",
      fields: [textField("parties", "Waitlist", "Nobody is waiting")],
    };
  }
  const fields = parties
    .slice(0, WAITLIST_CARD_LIMIT)
    .map((p, i) =>
      textField(
        `party-${i}`,
        typeof p.guestName === "string" && p.guestName !== "" ? p.guestName : "Guest",
        waitlistDetail(p)
      )
    );
  const more = parties.length - WAITLIST_CARD_LIMIT;
  if (more > 0) fields.push(textField("more", "More", `${more} more waiting`));
  return { title: "Waitlist", fields };
}

/** Read tools whose result renders as a resource card. A tool absent here keeps its model-composed view. */
const READ_TOOL_CARDS: Readonly<Record<string, CardBuilder>> = {
  list_tonight_changes: tonightChangesCard,
  list_waitlist: waitlistCard,
  get_venue_settings: venueSettingsCard,
  list_floor_plans: floorPlansCard,
  lookup_reservation: reservationsCard,
  list_today_reservations: reservationsCard,
  get_table_status: tableStatusCard,
  search_guests: searchGuestsCard,
  list_lapsing_guests: lapsingGuestsCard,
  get_deposit_status: depositCard,
};

/** The read-only card for a read tool's result; undefined for an unmapped tool or a failed or malformed result. */
export function describeReadResult(toolName: string, output: unknown): ReadCard | undefined {
  if (!Object.hasOwn(READ_TOOL_CARDS, toolName)) return undefined;
  if (typeof output !== "object" || output === null) return undefined;
  if (typeof (output as { error?: unknown }).error === "string") return undefined;
  return READ_TOOL_CARDS[toolName]!(output as Record<string, unknown>);
}
