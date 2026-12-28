import type { Prisma } from "../generated/prisma/index.js";

/** Accented names a search adds to the plain matches; far more than the 50 guests it shows. */
const MAX_ACCENT_MATCHES = 1000;

/** Lower case without accents, so "José" and "jose" compare equal (#14570). */
function foldName(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * The typed phone digits as every stored form holds them, or null for too few to mean a phone.
 * Leading zeros go: "07700…" is "+447700…" when dialled inside the country, and "0044…" is "+44…"
 * (#14569).
 */
function phoneSearchDigits(query: string): string | null {
  const digits = query.replace(/\D/g, "").replace(/^0+/, "");
  return digits.length >= 3 ? digits : null;
}

/** Ids of guests whose accented name matches once its accents are dropped. */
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
  const phoneDigits = phoneSearchDigits(query);
  const accented = await inVenue((tx) => accentedNameMatches(tx, venueId, folded));
  return {
    OR: [
      { name: { contains: query, mode: "insensitive" } },
      { name: { contains: folded, mode: "insensitive" } },
      { email: { contains: query, mode: "insensitive" } },
      { phone: { contains: query } },
      ...(phoneDigits ? [{ phone: { contains: phoneDigits } }] : []),
      ...(accented.length > 0 ? [{ id: { in: accented.map((guest) => guest.id) } }] : []),
    ],
  };
}
