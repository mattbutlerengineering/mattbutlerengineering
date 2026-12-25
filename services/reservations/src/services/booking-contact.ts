import { venueService } from "./venue.js";

interface SubmittedContact {
  guestEmail?: string;
  guestPhone?: string;
}

/**
 * Enforces the venue's `requireEmail` / `requirePhone` settings on a public
 * booking (#13792). Returns the refusal to show the guest, or `null` when the
 * submitted contact is enough. Must run inside the venue's RLS context.
 */
export async function missingRequiredContact(
  venueId: string,
  { guestEmail, guestPhone }: SubmittedContact
): Promise<string | null> {
  const settings = (await venueService.getById(venueId))?.settings;
  const missing = [
    ...(settings?.requireEmail === true && !guestEmail?.trim() ? ["an email address"] : []),
    ...(settings?.requirePhone === true && !guestPhone?.trim() ? ["a phone number"] : []),
  ];
  return missing.length === 0 ? null : `This venue requires ${missing.join(" and ")} to book.`;
}
