import type { CountryCode } from "libphonenumber-js";
import { prisma } from "./database.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { namesAgree } from "./guest-phone-merge.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { getCurrentVenueId } from "./venue-context-store.js";

/**
 * The guest whose phone was stored in an old format and never rewritten (#14563), or before the
 * venue's country was known (#14400), or null. `phone` is normalised. Postgres compares the last
 * seven digits whatever separates them, so few rows are read; `normalizeGuestPhone` then decides.
 *
 * Of several, the one `planPhoneMerge` would keep. If their names differ they may be different
 * people sharing a number, so none is picked: a wrong match would rename someone else's profile.
 */
export async function findGuestIdByOldPhone(
  venueId: string,
  phone: string,
  country: CountryCode | null
): Promise<string | null> {
  const digits = phone.replace(/\D/g, "");
  const rows = await inVenueTransaction(
    prisma,
    getCurrentVenueId(),
    (tx) => tx.$queryRaw<Array<{ id: string; name: string; phone: string }>>`
      SELECT id, name, phone FROM guests
      WHERE venue_id = ${venueId}
        AND phone <> ${phone}
        AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 7) = ${digits.slice(-7)}
      ORDER BY (COALESCE(email, '') <> '') DESC, visit_count DESC, created_at ASC
    `
  );
  const matches = rows.filter((row) => normalizeGuestPhone(row.phone, country) === phone);
  return namesAgree(matches) ? (matches[0]?.id ?? null) : null;
}
