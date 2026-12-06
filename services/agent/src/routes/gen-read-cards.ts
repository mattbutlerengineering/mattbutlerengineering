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

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];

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
  return guestsCard("Guests", records(output.guests), (g) => {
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
  const card = guestsCard("Lapsing guests", records(output.guests), (g) => {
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
  refunded: "Refunded",
  partial_refunded: "Partially refunded",
  forfeited: "Forfeited",
  uncollectable: "Uncollectable",
};

function money(cents: number, currency: unknown): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: typeof currency === "string" ? currency.toUpperCase() : "USD",
    }).format(cents / 100);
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
      Object.hasOwn(DEPOSIT_STATUS_LABELS, output.status)
        ? DEPOSIT_STATUS_LABELS[output.status]!
        : output.status
    ),
  ];
  if (typeof output.amountCents === "number") {
    fields.push(textField("amount", "Amount", money(output.amountCents, output.currency)));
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

/** Read tools whose result renders as a resource card. A tool absent here keeps its model-composed view. */
const READ_TOOL_CARDS: Readonly<Record<string, CardBuilder>> = {
  list_tonight_changes: tonightChangesCard,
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
