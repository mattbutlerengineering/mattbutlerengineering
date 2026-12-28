import { phoneSearchForms } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";

/** Guests this adds to the plain matches; far more than the 50 a search shows. */
const MAX_FOLDED_MATCHES = 1000;

/** Lower case without accents, so "José" and "jose" compare equal (#14570). */
function foldName(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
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
