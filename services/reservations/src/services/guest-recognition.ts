import type { GuestRecognition } from "@mbe/types";
import { prisma } from "./database.js";
import { lookupSiblingGroupRecognition } from "./group-guest-consent.js";
import { sameEmail } from "./email-match.js";

const UNRECOGNIZED: GuestRecognition = {
  recognized: false,
  firstName: null,
  visitCount: 0,
  hasPreferences: false,
};

function extractFirstName(fullName: string): string {
  const [first] = fullName.split(" ");
  return first ?? fullName;
}

function hasGuestPreferences(guest: { notes: string | null; tags: unknown }): boolean {
  if (guest.notes && guest.notes.trim().length > 0) {
    return true;
  }
  if (Array.isArray(guest.tags) && guest.tags.length > 0) {
    return true;
  }
  return false;
}

/**
 * Read-only lookup: recognize a guest by email within a venue.
 * Returns only safe public fields (first name, visit stats).
 * Never exposes id, email, notes, tags, lifetimeSpend, or venueId.
 */
export async function recognizeGuest(venueId: string, email: string): Promise<GuestRecognition> {
  // Case-insensitive: a returning guest who types their email with different
  // casing than the one on file (autofill, a capitalized first letter, ...)
  // must still be recognized, not treated as a stranger.
  const [guest, siblingRecognition] = await Promise.all([
    prisma.guest.findFirst({
      where: { venueId, email: sameEmail(email) },
    }),
    lookupSiblingGroupRecognition({ venueId, email }),
  ]);

  if (!guest) {
    return siblingRecognition ? { ...UNRECOGNIZED, siblingRecognition } : { ...UNRECOGNIZED };
  }

  return {
    recognized: true,
    firstName: extractFirstName(guest.name),
    visitCount: guest.visitCount,
    hasPreferences: hasGuestPreferences(guest),
    ...(siblingRecognition ? { siblingRecognition } : {}),
  };
}
