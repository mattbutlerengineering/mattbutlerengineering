import { venueService } from "./venue.js";

interface SubmittedContact {
  guestEmail?: string;
  guestPhone?: string;
}

/**
 * Which contact details the venue's `requireEmail` / `requirePhone` settings
 * still need. Must run inside the venue's RLS context.
 */
export async function requiredContactGaps(
  venueId: string,
  { guestEmail, guestPhone }: SubmittedContact
): Promise<{ email: boolean; phone: boolean }> {
  const settings = (await venueService.getById(venueId))?.settings;
  return {
    email: settings?.requireEmail === true && !guestEmail?.trim(),
    phone: settings?.requirePhone === true && !guestPhone?.trim(),
  };
}

/**
 * Enforces those settings on a public booking (#13792). Returns the refusal to
 * show the guest, or `null` when the submitted contact is enough.
 */
export async function missingRequiredContact(
  venueId: string,
  contact: SubmittedContact
): Promise<string | null> {
  const gaps = await requiredContactGaps(venueId, contact);
  const missing = [
    ...(gaps.email ? ["an email address"] : []),
    ...(gaps.phone ? ["a phone number"] : []),
  ];
  return missing.length === 0 ? null : `This venue requires ${missing.join(" and ")} to book.`;
}
