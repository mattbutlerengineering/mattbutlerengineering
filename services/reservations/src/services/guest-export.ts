import type { CommunicationPreference } from "@mbe/types";
import { classifyGuestSegment } from "@mbe/types";
import { canContact } from "./contact-policy.js";

/**
 * Consent-aware guest CSV export (#13704). RFC 4180 rows, spreadsheet
 * formula-injection neutralization, and no internal ids, notes or tokens:
 * only what an operator needs to own their guest list.
 */

export type ExportSegment = "all" | "vip" | "repeat" | "new";

/** The guest fields the export reads: a deliberate subset of the guests table. */
export interface GuestExportRecord {
  readonly name: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly visitCount: number;
  readonly noShowCount: number;
  readonly lastVisit: Date | null;
  readonly lifetimeSpend: string | null;
  readonly tags: readonly string[] | null;
  readonly dietaryRestrictions: readonly string[] | null;
  readonly communicationPreference: CommunicationPreference;
  readonly unsubscribed: boolean;
}

const COLUMNS = [
  "name",
  "email",
  "phone",
  "visitCount",
  "noShowCount",
  "lastVisit",
  "lifetimeSpend",
  "segment",
  "tags",
  "dietaryRestrictions",
  "communicationPreference",
  "marketingOptIn",
] as const;

const EOL = "\r\n";

export const CSV_HEADER = `${COLUMNS.join(",")}${EOL}`;

const FORMULA_LEAD = /^[=+\-@\t\r]/;

/** `+` and digits alone cannot carry a formula, and importers need it unaltered (#14379). */
const INTERNATIONAL_PHONE = /^\+\d{7,15}$/;

/** Spreadsheets run a cell that starts with one of these as a formula: defuse with `'`. */
export function neutralizeFormula(value: string): string {
  return FORMULA_LEAD.test(value) && !INTERNATIONAL_PHONE.test(value) ? `'${value}` : value;
}

/** One RFC 4180 field: neutralized, then quoted when it holds a comma, quote or line break. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const safe = neutralizeFormula(String(value));
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function joinList(values: readonly string[] | null): string {
  return (values ?? []).join("; ");
}

/**
 * `marketingOptIn` is the contact policy's marketing verdict, so it is false for an
 * unsubscribed guest and for a `transactional_only` preference alike.
 */
export function guestToCsvRow(guest: GuestExportRecord): string {
  const marketingOptIn = canContact(
    { unsubscribed: guest.unsubscribed, communicationPreference: guest.communicationPreference },
    "marketing"
  );
  const cells = [
    guest.name,
    guest.email,
    guest.phone,
    guest.visitCount,
    guest.noShowCount,
    guest.lastVisit?.toISOString() ?? null,
    guest.lifetimeSpend,
    classifyGuestSegment(guest.visitCount, guest.tags),
    joinList(guest.tags),
    joinList(guest.dietaryRestrictions),
    guest.communicationPreference,
    marketingOptIn,
  ];
  return `${cells.map(csvCell).join(",")}${EOL}`;
}

function inSegment(guest: GuestExportRecord, segment: ExportSegment): boolean {
  return (
    segment === "all" ||
    classifyGuestSegment(guest.visitCount, guest.tags).toLowerCase() === segment
  );
}

export interface StreamGuestCsvOptions {
  readonly batches: AsyncIterable<readonly GuestExportRecord[]>;
  /** Awaited per chunk, so a slow client applies backpressure to the read. */
  readonly write: (chunk: string) => Promise<void>;
  readonly segment: ExportSegment;
  readonly marketingOnly: boolean;
}

/** Writes the header, then one chunk per fetched batch; never holds the full list. */
export async function streamGuestCsv(
  options: StreamGuestCsvOptions
): Promise<{ rowCount: number }> {
  await options.write(CSV_HEADER);
  let rowCount = 0;
  for await (const batch of options.batches) {
    const rows = batch
      .filter((guest) => inSegment(guest, options.segment))
      .filter(
        (guest) =>
          !options.marketingOnly ||
          canContact(
            {
              unsubscribed: guest.unsubscribed,
              communicationPreference: guest.communicationPreference,
            },
            "marketing"
          )
      )
      .map(guestToCsvRow);
    rowCount += rows.length;
    await options.write(rows.join(""));
  }
  return { rowCount };
}
