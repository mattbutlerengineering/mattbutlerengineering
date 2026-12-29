/** Which way a column is sorted. */
type Direction = "asc" | "desc";

/** A cell as the sort sees it. Kinds never mix, so the order stays consistent across a column. */
interface CellValue {
  readonly kind: "number" | "clock" | "text";
  readonly amount: number;
  readonly text: string;
}

const KIND_ORDER = { number: 0, clock: 1, text: 2 } as const;
const BLANK = /^[\s\u2013\u2014-]*$/;
/** "10:00 PM", "7 pm", "1:00 p.m.", "21:15". */
const CLOCK_12 = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\.?$/i;
const CLOCK_24 = /^(\d{1,2}):(\d{2})$/;
/** What `Intl` writes round an amount: "$", "CA$", "$ US". A listed code only, so "VIP 1" is a name. */
const CURRENCY = /[A-Z]{0,2}\p{Sc}(?:\s[A-Z]{2}$)?|\b(?:USD|CAD|MXN|AUD|NZD|GBP|EUR|CHF|JPY)\b/u;
/** "1200.50", "-5", "+3", "12%", once the currency and the separators between thousands are gone. */
const AMOUNT = /^([-+\u2212]?)\s*(\d+(?:[.,]\d+)?)\s?%?$/;
const THOUSANDS = /(\d)[,\u00a0\u202f ](?=\d{3}(?!\d))/g;

function clockMinutes(text: string): number | null {
  const twelve = CLOCK_12.exec(text);
  if (twelve) {
    const afternoon = twelve[3]?.toLowerCase() === "p" ? 12 : 0;
    return ((Number(twelve[1]) % 12) + afternoon) * 60 + Number(twelve[2] ?? 0);
  }
  const full = CLOCK_24.exec(text);
  return full ? Number(full[1]) * 60 + Number(full[2]) : null;
}

function amountOf(text: string): number | null {
  const match = AMOUNT.exec(text.replace(CURRENCY, "").trim().replace(THOUSANDS, "$1"));
  if (!match) return null;
  const size = Number(match[2]?.replace(",", "."));
  return match[1] === "" || match[1] === "+" ? size : -size;
}

function read(value: unknown): CellValue {
  const text = String(value).trim();
  if (typeof value === "number") return { kind: "number", amount: value, text };
  const clock = clockMinutes(text);
  if (clock !== null) return { kind: "clock", amount: clock, text };
  const amount = amountOf(text);
  if (amount !== null) return { kind: "number", amount, text };
  return { kind: "text", amount: 0, text };
}

const isBlank = (value: unknown) => value == null || BLANK.test(String(value));

/**
 * Orders two table cells by what they say, not by their letters: 9 before 10, "$900" before
 * "$1,200", "7:00 PM" before "10:00 PM", "Table 2" before "Table 10". Blanks stay last both ways.
 */
export function compareCells(a: unknown, b: unknown, direction: Direction): number {
  const blanks = Number(isBlank(a)) - Number(isBlank(b));
  if (blanks !== 0 || isBlank(a)) return blanks;
  const x = read(a);
  const y = read(b);
  const order =
    KIND_ORDER[x.kind] - KIND_ORDER[y.kind] ||
    x.amount - y.amount ||
    x.text.localeCompare(y.text, undefined, { numeric: true });
  return direction === "asc" ? order : -order;
}
