import { toPublicVenueProfile } from "@mbe/types";
import {
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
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

/** Every US and Canadian area code starts with 2 to 9, so anything else was typed for elsewhere. */
const isImpossibleNorthAmerican = (parsed: PhoneNumber): boolean =>
  parsed.countryCallingCode === "1" && /^[01]/.test(parsed.nationalNumber);

/**
 * One stored shape per phone number, so "+15551234567" and "(555) 123-4567"
 * reach the same guest profile (#14279): a `+`, the country code and the number.
 *
 * A number typed without a code gets the code of `country` (#14400). A number stays as the digits
 * typed when the country is unknown, when it is not a possible number there, when it is a
 * placeholder such as "000-000-0000", or when it has an extension: colleagues can share the main
 * number.
 */
export function normalizeGuestPhone(
  phone: string | undefined | null,
  country: CountryCode | null
): string | null {
  const trimmed = phone?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  const asTyped = trimmed.startsWith("+") ? `+${digits}` : digits;
  if (new Set(digits).size === 1) return asTyped;
  const parsed = parsePhoneNumberFromString(trimmed, country ?? undefined);
  if (!parsed?.isPossible() || parsed.ext || isImpossibleNorthAmerican(parsed)) return asTyped;
  return parsed.number;
}
