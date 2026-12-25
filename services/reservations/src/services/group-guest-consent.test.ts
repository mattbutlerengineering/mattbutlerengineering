import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getGroupGuestConsentStatus,
  grantGroupGuestConsent,
  hasActiveGroupGuestConsent,
  hashGroupGuestEmail,
  isCrossVenueRecognitionEnabled,
  lookupSiblingGroupRecognition,
  normalizeGuestEmail,
  revokeGroupGuestConsent,
} from "./group-guest-consent.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: {
        findUnique: vi.fn(),
      },
      guest: {
        findFirst: vi.fn(),
      },
      venueGroupGuestConsent: {
        upsert: vi.fn(),
        updateMany: vi.fn(),
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  });
});

import { prisma } from "./database.js";

function mockSiblingVenuesQuery(siblingIds: string[]) {
  const txQueryRaw = vi.fn().mockResolvedValue(siblingIds.map((id) => ({ id })));
  const txExecuteRawUnsafe = vi.fn().mockResolvedValue(0);
  vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: unknown) => {
    const tx = {
      $queryRaw: txQueryRaw,
      $executeRawUnsafe: txExecuteRawUnsafe,
      $executeRaw: vi.fn().mockResolvedValue(0),
    };
    return (fn as (client: typeof tx) => unknown)(tx);
  });
  return { txQueryRaw, txExecuteRawUnsafe };
}

describe("group-guest-consent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("MANAGE_TOKEN_SECRET", "test-group-consent-secret");
  });

  describe("normalizeGuestEmail & hashGroupGuestEmail", () => {
    it("normalizes whitespace and casing consistently", () => {
      expect(normalizeGuestEmail("  Alice@Example.COM \t")).toBe("alice@example.com");
      expect(hashGroupGuestEmail("  Alice@Example.com ")).toBe(
        hashGroupGuestEmail("alice@example.com")
      );
    });

    it("produces a 64-char hex HMAC-SHA256 digest keyed by the server secret", () => {
      const h1 = hashGroupGuestEmail("alice@example.com", "secret-a");
      const h2 = hashGroupGuestEmail("alice@example.com", "secret-b");
      expect(h1).toMatch(/^[0-9a-f]{64}$/);
      expect(h1).not.toBe(h2);
      expect(h1).not.toContain("alice");
    });
  });

  describe("isCrossVenueRecognitionEnabled", () => {
    it("returns true only when settings.crossVenueRecognitionEnabled === true", () => {
      expect(isCrossVenueRecognitionEnabled({ crossVenueRecognitionEnabled: true })).toBe(true);
      expect(isCrossVenueRecognitionEnabled({ crossVenueRecognitionEnabled: false })).toBe(false);
      expect(isCrossVenueRecognitionEnabled({ crossVenueRecognitionEnabled: "true" })).toBe(false);
      expect(isCrossVenueRecognitionEnabled({ crossVenueRecognitionEnabled: 1 })).toBe(false);
      expect(isCrossVenueRecognitionEnabled({})).toBe(false);
      expect(isCrossVenueRecognitionEnabled(null)).toBe(false);
      expect(isCrossVenueRecognitionEnabled(undefined)).toBe(false);
    });
  });

  describe("grant, revoke, and check consent", () => {
    it("upserts consent with normalized HMAC hash and clears revokedAt", async () => {
      const now = new Date("2026-12-25T12:00:00.000Z");
      vi.mocked(prisma.venueGroupGuestConsent.upsert).mockResolvedValueOnce({
        consentedAt: now,
      } as never);

      const res = await grantGroupGuestConsent({
        venueGroupId: "grp-1",
        guestEmail: "  Alice@Example.com ",
        now,
      });

      const expectedHash = hashGroupGuestEmail("alice@example.com");
      expect(prisma.venueGroupGuestConsent.upsert).toHaveBeenCalledWith({
        where: {
          venueGroupId_guestEmailHash: {
            venueGroupId: "grp-1",
            guestEmailHash: expectedHash,
          },
        },
        create: {
          venueGroupId: "grp-1",
          guestEmailHash: expectedHash,
          consentedAt: now,
          revokedAt: null,
        },
        update: {
          consentedAt: now,
          revokedAt: null,
        },
        select: { consentedAt: true },
      });
      expect(res).toEqual({ consentedAt: now.toISOString(), revokedAt: null });
    });

    it("revokes an active consent by stamping revokedAt", async () => {
      const now = new Date("2026-12-25T13:00:00.000Z");
      vi.mocked(prisma.venueGroupGuestConsent.updateMany).mockResolvedValueOnce({
        count: 1,
      } as never);

      const res = await revokeGroupGuestConsent({
        venueGroupId: "grp-1",
        guestEmail: "ALICE@example.com",
        now,
      });

      expect(prisma.venueGroupGuestConsent.updateMany).toHaveBeenCalledWith({
        where: {
          venueGroupId: "grp-1",
          guestEmailHash: hashGroupGuestEmail("alice@example.com"),
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      expect(res).toEqual({ revoked: true, revokedAt: now.toISOString() });
    });

    it("hasActiveGroupGuestConsent returns true only for unrevoked rows", async () => {
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        revokedAt: null,
      } as never);
      expect(
        await hasActiveGroupGuestConsent({ venueGroupId: "grp-1", guestEmail: "alice@example.com" })
      ).toBe(true);

      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        revokedAt: new Date("2026-12-25T13:00:00.000Z"),
      } as never);
      expect(
        await hasActiveGroupGuestConsent({ venueGroupId: "grp-1", guestEmail: "alice@example.com" })
      ).toBe(false);

      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce(null as never);
      expect(
        await hasActiveGroupGuestConsent({ venueGroupId: "grp-1", guestEmail: "alice@example.com" })
      ).toBe(false);
    });
  });

  describe("getGroupGuestConsentStatus", () => {
    it("returns available: false when email is missing or venue is ungrouped/disabled", async () => {
      expect(await getGroupGuestConsentStatus({ venueId: "v-1", guestEmail: null })).toEqual({
        available: false,
        groupName: null,
        consented: false,
        consentedAt: null,
        revokedAt: null,
      });
      expect(prisma.venue.findUnique).not.toHaveBeenCalled();

      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: null,
        venueGroup: null,
      } as never);
      expect(
        await getGroupGuestConsentStatus({ venueId: "v-1", guestEmail: "a@example.com" })
      ).toEqual({
        available: false,
        groupName: null,
        consented: false,
        consentedAt: null,
        revokedAt: null,
      });

      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: false },
        },
      } as never);
      expect(
        await getGroupGuestConsentStatus({ venueId: "v-1", guestEmail: "a@example.com" })
      ).toEqual({
        available: false,
        groupName: null,
        consented: false,
        consentedAt: null,
        revokedAt: null,
      });
    });

    it("returns full status when group setting is enabled", async () => {
      const consentedAt = new Date("2026-12-25T10:00:00.000Z");
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: true },
        },
      } as never);
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        consentedAt,
        revokedAt: null,
      } as never);

      expect(
        await getGroupGuestConsentStatus({ venueId: "v-1", guestEmail: "Alice@Example.com" })
      ).toEqual({
        available: true,
        groupName: "Harbor Group",
        consented: true,
        consentedAt: consentedAt.toISOString(),
        revokedAt: null,
      });
    });
  });

  describe("lookupSiblingGroupRecognition", () => {
    it("returns null when venue is removed from its group", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: null,
        venueGroup: null,
      } as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "alice@example.com",
      });
      expect(res).toBeNull();
      expect(prisma.venueGroupGuestConsent.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("returns null when group setting crossVenueRecognitionEnabled is false", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: false },
        },
      } as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "alice@example.com",
      });
      expect(res).toBeNull();
      expect(prisma.venueGroupGuestConsent.findUnique).not.toHaveBeenCalled();
    });

    it("returns null when guest has no consent row", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: true },
        },
      } as never);
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce(null as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "alice@example.com",
      });
      expect(res).toBeNull();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("stops sibling lookup immediately when consent is revoked", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: true },
        },
      } as never);
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        revokedAt: new Date("2026-12-25T13:00:00.000Z"),
      } as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "alice@example.com",
      });
      expect(res).toBeNull();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.guest.findFirst).not.toHaveBeenCalled();
    });

    it("exposes ONLY Regulars Club badge and dietary restrictions, never staffNotes or contact details", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: true },
        },
      } as never);
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        revokedAt: null,
      } as never);
      const { txQueryRaw } = mockSiblingVenuesQuery(["venue-a", "venue-c"]);
      vi.mocked(prisma.guest.findFirst)
        .mockResolvedValueOnce({
          dietaryRestrictions: ["Gluten-Free", "  Peanut Allergy "],
          memberships: [{ tier: "REGULAR" }],
          staffNotes: [{ text: "PRIVATE STAFF NOTE", createdBy: "mgr", createdAt: "2026-01-01" }],
          visitCount: 42,
          phone: "+1-555-999-0000",
          email: "alice@example.com",
        } as never)
        .mockResolvedValueOnce({
          dietaryRestrictions: ["gluten-free", "Shellfish", ""],
          memberships: [],
          staffNotes: [{ text: "ANOTHER SECRET", createdBy: "host", createdAt: "2026-01-02" }],
        } as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "  Alice@Example.com ",
      });

      expect(txQueryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.guest.findFirst).toHaveBeenCalledWith({
        where: {
          venueId: "venue-a",
          email: { equals: "alice@example.com", mode: "insensitive" },
        },
        select: {
          dietaryRestrictions: true,
          memberships: {
            where: { venueId: "venue-a", status: "ACTIVE" },
            select: { tier: true },
            take: 1,
          },
        },
      });
      expect(res).toEqual({
        regularsClub: true,
        dietaryRestrictions: ["Gluten-Free", "Peanut Allergy", "Shellfish"],
      });
      expect(res).not.toHaveProperty("staffNotes");
      expect(res).not.toHaveProperty("visitCount");
      expect(res).not.toHaveProperty("lastVisit");
      expect(res).not.toHaveProperty("phone");
      expect(res).not.toHaveProperty("email");
    });

    it("returns null when consented sibling rows carry neither membership nor dietary restrictions", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        venueGroupId: "grp-1",
        venueGroup: {
          id: "grp-1",
          name: "Harbor Group",
          settings: { crossVenueRecognitionEnabled: true },
        },
      } as never);
      vi.mocked(prisma.venueGroupGuestConsent.findUnique).mockResolvedValueOnce({
        revokedAt: null,
      } as never);
      mockSiblingVenuesQuery(["venue-a"]);
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
        dietaryRestrictions: [],
        memberships: [],
      } as never);

      const res = await lookupSiblingGroupRecognition({
        venueId: "venue-b",
        email: "alice@example.com",
      });
      expect(res).toBeNull();
    });
  });
});
