import { phoneSearchForms } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";

/** Rows this adds to the plain matches; far more than one page shows. */
const MAX_FOLDED_MATCHES = 1000;

/** Lower case without accents, so "José" and "jose" compare equal (#14570). */
function foldName(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Prisma passes these to LIKE as they are, where "%" and "_" would match anything. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

/**
 * Ids of guests, latest visitors first, whose accented name matches once its accents are dropped,
 * or whose phone was stored in an old format (#14563) and matches by its digits.
 */
function foldedMatches(
  tx: Prisma.TransactionClient,
  venueId: string,
  folded: string,
  phoneForms: string[]
): Promise<{ id: string }[]> {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM guests
    WHERE venue_id = ${venueId}
      AND (
        (octet_length(name) <> char_length(name)
          AND strpos(lower(regexp_replace(normalize(name, NFD), '[\\u0300-\\u036f]', '', 'g')), ${folded}) > 0)
        OR (phone ~ '[^0-9+]'
          AND regexp_replace(phone, '[^0-9]', '', 'g') LIKE ANY (${phoneForms.map((digits) => `%${digits}%`)}::text[]))
      )
    ORDER BY last_visit DESC NULLS LAST, name
    LIMIT ${MAX_FOLDED_MATCHES}`;
}

/**
 * Ids of guests, latest visitors first, whose whole name is the typed text, ignoring case and
 * accents, so search can show them ahead of the many names that only contain it (#15675).
 */
export async function sameNameGuestIds(
  typed: string,
  venueId: string,
  inVenue: <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>,
  limit: number
): Promise<string[]> {
  const folded = foldName(typed.trim());
  if (!folded) return [];
  const rows = await inVenue(
    (tx) =>
      tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM guests
      WHERE venue_id = ${venueId}
        AND lower(regexp_replace(normalize(btrim(name), NFD), '[\\u0300-\\u036f]', '', 'g')) = ${folded}
      ORDER BY last_visit DESC NULLS LAST, name
      LIMIT ${limit}`
  );
  return rows.map((row) => row.id);
}

/** Matches typed text against a guest's name, email or phone, ignoring case, accents and spacing. */
export async function guestTextMatch(
  typed: string,
  venueId: string,
  inVenue: <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>
): Promise<Prisma.GuestWhereInput | null> {
  const query = typed.trim();
  if (!query) return null;
  const folded = foldName(query);
  const phoneForms = phoneSearchForms(query);
  const matches = await inVenue((tx) => foldedMatches(tx, venueId, folded, phoneForms));
  return {
    OR: [
      { name: { contains: escapeLike(query), mode: "insensitive" } },
      { name: { contains: escapeLike(folded), mode: "insensitive" } },
      { email: { contains: escapeLike(query), mode: "insensitive" } },
      { phone: { contains: escapeLike(query) } },
      ...phoneForms.map((digits) => ({ phone: { contains: digits } })),
      ...(matches.length > 0 ? [{ id: { in: matches.map((guest) => guest.id) } }] : []),
    ],
  };
}

/** Matches typed text against the name on a booking, ignoring case and accents (#14762). */
export async function bookingNameMatch(
  tx: Prisma.TransactionClient,
  typed: string,
  venueId: string | undefined,
  date: Date | undefined
): Promise<Prisma.ReservationWhereInput> {
  const query = typed.trim();
  const folded = foldName(query);
  const accented = venueId
    ? await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM reservations
        WHERE venue_id = ${venueId}
          AND (${date ?? null}::date IS NULL OR date = ${date ?? null}::date)
          AND octet_length(guest_name) <> char_length(guest_name)
          AND strpos(lower(regexp_replace(normalize(guest_name, NFD), '[\\u0300-\\u036f]', '', 'g')), ${folded}) > 0
        ORDER BY start_time DESC, id
        LIMIT ${MAX_FOLDED_MATCHES}`
    : [];
  return {
    OR: [
      { guestName: { contains: escapeLike(query), mode: "insensitive" } },
      { guestName: { contains: escapeLike(folded), mode: "insensitive" } },
      ...(accented.length > 0 ? [{ id: { in: accented.map((row) => row.id) } }] : []),
    ],
  };
}
