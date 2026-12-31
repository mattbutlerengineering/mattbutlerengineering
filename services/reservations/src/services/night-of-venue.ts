import { toPublicVenueProfile, type VenueProfile } from "@mbe/types";

export type VenueAddress = NonNullable<VenueProfile["address"]>;

/** Matches the plan's cap on `Venue.settings.tonightNote`; a longer stored value is ignored, never truncated. */
const TONIGHT_NOTE_MAX_LENGTH = 200;

/** The longest phone the settings form and the assistant save. */
const PHONE_MAX_LENGTH = 40;

/**
 * The venue fields guest pages need beyond name/timezone: the public postal
 * address (allow-listed through `toPublicVenueProfile`, the same projection the
 * public venue config uses), the phone and the venue's note for tonight.
 * `settings` is free-form JSON, so all fail closed: absent, wrongly typed,
 * blank or oversized values are omitted.
 */
export function nightOfVenueFields(settings: unknown): {
  address?: VenueAddress;
  phone?: string;
  tonightNote?: string;
} {
  const record = typeof settings === "object" && settings !== null ? settings : {};
  const { address } = toPublicVenueProfile((record as { profile?: unknown }).profile);
  const rawNote = (record as { tonightNote?: unknown }).tonightNote;
  const note = typeof rawNote === "string" ? rawNote.trim() : "";
  const rawPhone = (record as { phone?: unknown }).phone;
  const phone = typeof rawPhone === "string" ? rawPhone.trim() : "";
  return {
    ...(address ? { address } : {}),
    ...(phone.length > 0 && phone.length <= PHONE_MAX_LENGTH ? { phone } : {}),
    ...(note.length > 0 && note.length <= TONIGHT_NOTE_MAX_LENGTH ? { tonightNote: note } : {}),
  };
}

/** The venue's saved address on one line for emails and calendar entries, or null when it has none. */
export function venueAddressLine(settings: unknown): string | null {
  const { address } = nightOfVenueFields(settings);
  if (!address) return null;
  return [
    address.line1,
    address.line2,
    address.city,
    `${address.region} ${address.postalCode}`,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}
