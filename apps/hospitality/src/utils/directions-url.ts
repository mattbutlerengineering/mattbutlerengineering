import type { ManagedVenueAddress } from "@mbe/api-client";

const MAPS_SEARCH_URL = "https://www.google.com/maps/search/";

/** "1 Market St, Portland, OR 97201": for reading, so without the country. */
export function addressLine(address: ManagedVenueAddress): string {
  const { line1, line2, city, region, postalCode } = address;
  return [line1, line2, city, `${region} ${postalCode}`].filter(Boolean).join(", ");
}

/** "Venue, 1 Market St, Portland, OR 97201, US", or the venue's name alone when it has no address. */
export function venueNameAndAddress(
  venueName: string,
  address: ManagedVenueAddress | undefined
): string {
  const parts = address
    ? [
        venueName,
        address.line1,
        address.line2,
        address.city,
        `${address.region} ${address.postalCode}`,
        address.country,
      ]
    : [venueName];
  return parts.filter((part): part is string => Boolean(part)).join(", ");
}

/**
 * Maps deep link for "Get directions": a search for the venue name plus its postal address when
 * the venue has one, else for the name alone. The query goes through `URLSearchParams`, so every
 * component is percent-encoded and nothing the venue typed can add a parameter or change the host.
 */
export function buildDirectionsUrl(
  venueName: string,
  address: ManagedVenueAddress | undefined
): string {
  const params = new URLSearchParams({
    api: "1",
    query: venueNameAndAddress(venueName, address),
  });
  return `${MAPS_SEARCH_URL}?${params.toString()}`;
}
