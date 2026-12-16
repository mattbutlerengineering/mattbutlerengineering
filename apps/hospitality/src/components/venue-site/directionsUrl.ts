import type { VenueProfile } from "@mbe/types";

type Address = NonNullable<VenueProfile["address"]>;

/** Maps search URL for a venue address. Google's `api=1` search link opens the Maps app on iOS and Android; no API key. */
export function directionsUrl(address: Address): string {
  const query = [
    address.line1,
    address.line2,
    address.city,
    address.region,
    address.postalCode,
    address.country,
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");
  const params = new URLSearchParams({ api: "1", query });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}
