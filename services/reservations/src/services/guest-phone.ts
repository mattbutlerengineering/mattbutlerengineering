import { toPublicVenueProfile } from "@mbe/types";
import {
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";

/**
 * The country a number typed without a code belongs to: the one in the venue's address
 * (Settings, Venue profile). Null when the venue has no address or its country has no phone plan.
 */
export function phoneCountryOf(venueSettings: unknown): CountryCode | null {
  const profile = (venueSettings as { profile?: unknown } | null | undefined)?.profile;
  const country = toPublicVenueProfile(profile).address?.country.toUpperCase();
  return country && isSupportedCountry(country) ? country : null;
}

/**
 * One stored shape per phone number, so "+15551234567" and "(555) 123-4567"
 * reach the same guest profile (#14279). Digits only, with a leading `+`
 * kept for numbers typed with one.
 *
 * A number typed without a code gets the code of `country` (#14400). It stays as bare digits when
 * the country is unknown, when it is not a possible number there, or when it is a placeholder
 * such as "000-000-0000".
 */
export function normalizeGuestPhone(
  phone: string | undefined | null,
  country: CountryCode | null
): string | null {
  const trimmed = phone?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (!country || new Set(digits).size === 1) return digits;
  const parsed = parsePhoneNumberFromString(trimmed, country);
  return parsed?.isPossible() ? parsed.number : digits;
}
