import { phoneSearchForms } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";

/** Accented names a search adds to the plain matches; far more than the 50 guests it shows. */
const MAX_ACCENT_MATCHES = 1000;

/** Lower case without accents, so "José" and "jose" compare equal (#14570). */
function foldName(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/** Prisma passes these to LIKE as they are, where "%" and "_" would match anything. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

/** Ids of guests whose accented name matches once its accents are dropped, latest visitors first. */
function accentedNameMatches(
  tx: Prisma.TransactionClient,
  venueId: string,
  folded: string
): Promise<{ id: string }[]> {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM guests
    WHERE venue_id = ${venueId}
      AND octet_length(name) <> char_length(name)
      AND strpos(lower(regexp_replace(normalize(name, NFD), '[\\u0300-\\u036f]', '', 'g')), ${folded}) > 0
    ORDER BY last_visit DESC NULLS LAST, name
    LIMIT ${MAX_ACCENT_MATCHES}`;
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
  const accented = await inVenue((tx) => accentedNameMatches(tx, venueId, folded));
  return {
    OR: [
      { name: { contains: escapeLike(query), mode: "insensitive" } },
      { name: { contains: escapeLike(folded), mode: "insensitive" } },
      { email: { contains: escapeLike(query), mode: "insensitive" } },
      { phone: { contains: escapeLike(query) } },
      ...phoneSearchForms(query).map((digits) => ({ phone: { contains: digits } })),
      ...(accented.length > 0 ? [{ id: { in: accented.map((guest) => guest.id) } }] : []),
    ],
  };
}
