import { prisma } from "./database.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { getCurrentVenueId } from "./venue-context-store.js";

/**
 * The guest whose phone was stored in an old format and never rewritten (#14563), or null.
 * `phone` is normalised. Postgres compares the digits whatever separates them, so only matching
 * rows are read; `normalizeGuestPhone` then settles the leading `+`.
 *
 * Of several, the one `planPhoneMerge` would keep. If their names differ they may be different
 * people sharing a number, so none is picked: a wrong match would rename someone else's profile.
 */
export async function findGuestIdByOldPhone(
  venueId: string,
  phone: string
): Promise<string | null> {
  const digits = phone.replace(/\D/g, "");
  const rows = await inVenueTransaction(
    prisma,
    getCurrentVenueId(),
    (tx) => tx.$queryRaw<Array<{ id: string; name: string; phone: string }>>`
      SELECT id, name, phone FROM guests
      WHERE venue_id = ${venueId}
        AND phone ~ '[^0-9+]'
        AND regexp_replace(phone, '[^0-9]', '', 'g') = ${digits}
      ORDER BY (COALESCE(email, '') <> '') DESC, visit_count DESC, created_at ASC
    `
  );
  const matches = rows.filter((row) => normalizeGuestPhone(row.phone) === phone);
  const names = new Set(matches.map((row) => row.name.trim().toLowerCase()));
  return names.size === 1 ? (matches[0]?.id ?? null) : null;
}
