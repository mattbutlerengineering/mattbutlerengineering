import type { CountryCode } from "libphonenumber-js";
import { phoneCountryOf } from "./guest-phone.js";

interface VenueReader {
  venue: {
    findUnique(args: {
      where: { id: string };
      select: { settings: true };
    }): Promise<{ settings: unknown } | null>;
  };
}

/** {@link phoneCountryOf} for a stored venue. */
export async function getPhoneCountry(
  db: VenueReader,
  venueId: string
): Promise<CountryCode | null> {
  const venue = await db.venue.findUnique({ where: { id: venueId }, select: { settings: true } });
  return phoneCountryOf(venue?.settings);
}
