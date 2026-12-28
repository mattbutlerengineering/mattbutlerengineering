import { createHmac } from "node:crypto";
import type { GroupGuestConsentStatus, SiblingGroupRecognition } from "@mbe/types";
import { getManageTokenConfig } from "../config/manage-token.js";
import { assumeAppRole } from "./assume-app-role.js";
import { prisma } from "./database.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { sameEmail } from "./email-match.js";

/**
 * Multi-Venue Group Command Center [6/8] (#13703):
 * Opt-in cross-venue guest consent and sibling Regulars Club / dietary recognition.
 *
 * Isolation guarantees:
 * - Default per-venue `Guest` isolation remains strict unless BOTH
 *   `VenueGroup.settings.crossVenueRecognitionEnabled === true` AND an unrevoked
 *   `VenueGroupGuestConsent` row exists for `(venueGroupId, guestEmailHash)`.
 * - Raw guest email is never stored in `venue_group_guest_consents`; only a
 *   domain-separated HMAC-SHA256 digest over `email.trim().toLowerCase()`.
 * - Sibling lookups read through `app_cross_venue_venues(venueGroupId)` and
 *   select ONLY `dietaryRestrictions` and active `GuestMembership.tier` —
 *   NEVER `staffNotes`, visit histories, notes, tags, or contact details.
 * - Revoking sets `revokedAt` and stops sibling lookup immediately.
 */

const EMAIL_HASH_DOMAIN = "venue-group-consent:";

const INACTIVE_CONSENT_STATUS: GroupGuestConsentStatus = {
  available: false,
  groupName: null,
  consented: false,
  consentedAt: null,
  revokedAt: null,
};

function getConsentHmacSecret(): string {
  return getManageTokenConfig({
    nodeEnv: process.env.NODE_ENV,
    secret: process.env.MANAGE_TOKEN_SECRET,
  }).secret;
}

/** Normalizes guest email for deterministic group consent hashing and matching. */
export function normalizeGuestEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Computes the server-keyed HMAC-SHA256 digest stored in `VenueGroupGuestConsent.guestEmailHash`.
 * Reuses the existing `MANAGE_TOKEN_SECRET` so no new production secret is required.
 */
export function hashGroupGuestEmail(email: string, secret?: string): string {
  const key = secret ?? getConsentHmacSecret();
  return createHmac("sha256", key)
    .update(`${EMAIL_HASH_DOMAIN}${normalizeGuestEmail(email)}`)
    .digest("hex");
}

/** Strict gate check: recognition is enabled only when the group setting is literally `true`. */
export function isCrossVenueRecognitionEnabled(settings: unknown): boolean {
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
    return false;
  }
  return (settings as Record<string, unknown>).crossVenueRecognitionEnabled === true;
}

/** Grants (or re-grants after revocation) explicit guest consent for a venue group. */
export async function grantGroupGuestConsent(input: {
  venueGroupId: string;
  guestEmail: string;
  now?: Date;
}): Promise<{ consentedAt: string; revokedAt: null }> {
  const guestEmailHash = hashGroupGuestEmail(input.guestEmail);
  const now = input.now ?? new Date();
  const row = await prisma.venueGroupGuestConsent.upsert({
    where: {
      venueGroupId_guestEmailHash: {
        venueGroupId: input.venueGroupId,
        guestEmailHash,
      },
    },
    create: {
      venueGroupId: input.venueGroupId,
      guestEmailHash,
      consentedAt: now,
      revokedAt: null,
    },
    update: {
      consentedAt: now,
      revokedAt: null,
    },
    select: {
      consentedAt: true,
    },
  });
  return { consentedAt: row.consentedAt.toISOString(), revokedAt: null };
}

/** Revokes an active guest consent immediately by stamping `revokedAt`. Idempotent. */
export async function revokeGroupGuestConsent(input: {
  venueGroupId: string;
  guestEmail: string;
  now?: Date;
}): Promise<{ revoked: boolean; revokedAt: string }> {
  const guestEmailHash = hashGroupGuestEmail(input.guestEmail);
  const now = input.now ?? new Date();
  const { count } = await prisma.venueGroupGuestConsent.updateMany({
    where: {
      venueGroupId: input.venueGroupId,
      guestEmailHash,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
    },
  });
  return { revoked: count > 0, revokedAt: now.toISOString() };
}

/** Returns true only when an unrevoked consent row exists for `(venueGroupId, guestEmail)`. */
export async function hasActiveGroupGuestConsent(input: {
  venueGroupId: string;
  guestEmail: string;
}): Promise<boolean> {
  const guestEmailHash = hashGroupGuestEmail(input.guestEmail);
  const row = await prisma.venueGroupGuestConsent.findUnique({
    where: {
      venueGroupId_guestEmailHash: {
        venueGroupId: input.venueGroupId,
        guestEmailHash,
      },
    },
    select: { revokedAt: true },
  });
  return row !== null && row.revokedAt === null;
}

interface VenueGroupInfo {
  venueGroupId: string;
  name: string;
  settings: unknown;
}

async function loadVenueGroupInfo(venueId: string): Promise<VenueGroupInfo | null> {
  const venue = await runWithVenueContext(venueId, () =>
    prisma.venue.findUnique({
      where: { id: venueId },
      select: {
        venueGroupId: true,
        venueGroup: {
          select: {
            id: true,
            name: true,
            settings: true,
          },
        },
      },
    })
  );
  if (!venue?.venueGroupId || !venue.venueGroup) {
    return null;
  }
  return {
    venueGroupId: venue.venueGroupId,
    name: venue.venueGroup.name,
    settings: venue.venueGroup.settings,
  };
}

/**
 * Reads the consent status for the guest-facing manage page.
 * Returns `available: false` when the venue is ungrouped, the group has not enabled
 * `crossVenueRecognitionEnabled`, or the reservation has no email address.
 */
export async function getGroupGuestConsentStatus(input: {
  venueId: string;
  guestEmail: string | null | undefined;
}): Promise<GroupGuestConsentStatus> {
  const email = input.guestEmail?.trim() ?? "";
  if (!email) {
    return { ...INACTIVE_CONSENT_STATUS };
  }
  const group = await loadVenueGroupInfo(input.venueId);
  if (!group || !isCrossVenueRecognitionEnabled(group.settings)) {
    return { ...INACTIVE_CONSENT_STATUS };
  }
  const guestEmailHash = hashGroupGuestEmail(email);
  const row = await prisma.venueGroupGuestConsent.findUnique({
    where: {
      venueGroupId_guestEmailHash: {
        venueGroupId: group.venueGroupId,
        guestEmailHash,
      },
    },
    select: {
      consentedAt: true,
      revokedAt: true,
    },
  });
  return {
    available: true,
    groupName: group.name,
    consented: row !== null && row.revokedAt === null,
    consentedAt: row ? row.consentedAt.toISOString() : null,
    revokedAt: row?.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

/** Helper for route handlers that need group metadata + enabled state before granting/revoking. */
export async function resolveVenueGroupForConsent(venueId: string): Promise<{
  venueGroupId: string;
  groupName: string;
  enabled: boolean;
} | null> {
  const group = await loadVenueGroupInfo(venueId);
  if (!group) return null;
  return {
    venueGroupId: group.venueGroupId,
    groupName: group.name,
    enabled: isCrossVenueRecognitionEnabled(group.settings),
  };
}

function collectDietaryRestrictions(target: Map<string, string>, raw: unknown): void {
  if (!Array.isArray(raw)) return;
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!target.has(key)) {
      target.set(key, trimmed);
    }
  }
}

/**
 * Looks up Regulars Club badge and dietary restrictions across sister venues in the
 * same `VenueGroup`. Returns `null` when:
 * - the venue is not in a group (or was removed from its group),
 * - `VenueGroup.settings.crossVenueRecognitionEnabled !== true`,
 * - no unrevoked `VenueGroupGuestConsent` row exists for the normalized email hash, or
 * - no sibling venue matches a Regulars Club membership or dietary restriction.
 *
 * Strictly never selects or returns `staffNotes`, notes, tags, visit histories,
 * lifetime spend, or contact details from sister venues.
 */
export async function lookupSiblingGroupRecognition(input: {
  venueId: string;
  email: string;
}): Promise<SiblingGroupRecognition | null> {
  const normalizedEmail = normalizeGuestEmail(input.email);
  if (!normalizedEmail) {
    return null;
  }

  const group = await loadVenueGroupInfo(input.venueId);
  if (!group || !isCrossVenueRecognitionEnabled(group.settings)) {
    return null;
  }

  const consented = await hasActiveGroupGuestConsent({
    venueGroupId: group.venueGroupId,
    guestEmail: normalizedEmail,
  });
  if (!consented) {
    return null;
  }

  const siblingVenues = await prisma.$transaction(async (tx) => {
    await assumeAppRole(tx);
    return tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app_cross_venue_venues(${group.venueGroupId}::text)
      WHERE id <> ${input.venueId}
    `;
  });

  if (siblingVenues.length === 0) {
    return null;
  }

  let regularsClub = false;
  const dietary = new Map<string, string>();

  for (const sibling of siblingVenues) {
    const match = await runWithVenueContext(sibling.id, () =>
      prisma.guest.findFirst({
        where: {
          venueId: sibling.id,
          email: sameEmail(normalizedEmail),
        },
        select: {
          dietaryRestrictions: true,
          memberships: {
            where: { venueId: sibling.id, status: "ACTIVE" },
            select: { tier: true },
            take: 1,
          },
        },
      })
    );
    if (!match) continue;
    if (Array.isArray(match.memberships) && match.memberships.length > 0) {
      regularsClub = true;
    }
    collectDietaryRestrictions(dietary, match.dietaryRestrictions);
  }

  if (!regularsClub && dietary.size === 0) {
    return null;
  }

  return {
    regularsClub,
    dietaryRestrictions: [...dietary.values()],
  };
}
