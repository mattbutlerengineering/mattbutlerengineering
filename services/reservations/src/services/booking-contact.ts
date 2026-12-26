import { isValidGuestPhone } from "@mbe/types";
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

/**
 * The refusal to show the guest when `guestPhone` is given but not a real phone number, or
 * `null` when it's blank (no phone given) or valid. `guestEmail` already gets a format check from
 * the request schema's `z.email()`; `guestPhone` schemas only cap length, so without this a public
 * booking could store a phone number no venue could ever call or text.
 */
export function invalidGuestPhoneReason(guestPhone: string | undefined): string | null {
  const trimmed = guestPhone?.trim();
  if (!trimmed) return null;
  return isValidGuestPhone(trimmed) ? null : "Enter a valid phone number.";
}
