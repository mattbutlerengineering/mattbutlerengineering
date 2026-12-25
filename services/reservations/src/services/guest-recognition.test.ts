import { describe, it, expect, vi, beforeEach } from "vitest";
import { recognizeGuest } from "./guest-recognition.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: {
        findFirst: vi.fn(),
      },
      guest: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
      },
    },
  });
});

vi.mock("./group-guest-consent.js", () => ({
  lookupSiblingGroupRecognition: vi.fn().mockResolvedValue(null),
}));

import { prisma } from "./database.js";
import { lookupSiblingGroupRecognition } from "./group-guest-consent.js";

const mockVenue = {
  id: "venue-123",
  slug: "the-oak-table",
  name: "The Oak Table",
};

describe("recognizeGuest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns recognized guest with first name, visit count, and preferences flag (no phone)", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-1",
      venueId: "venue-123",
      email: "jane@example.com",
      phone: "+1-555-999-1234",
      name: "Jane Smith",
      notes: null,
      visitCount: 7,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "jane@example.com");

    expect(result).toEqual({
      recognized: true,
      firstName: "Jane",
      visitCount: 7,
      hasPreferences: false,
    });
  });

  it("does NOT include phone in recognition response", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-1",
      venueId: "venue-123",
      email: "jane@example.com",
      phone: "+1-555-999-1234",
      name: "Jane Smith",
      notes: null,
      visitCount: 7,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "jane@example.com");

    expect(result).not.toHaveProperty("phone");
  });

  it("recognizes a returning guest whose typed email differs only in case from the one on file", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-1",
      venueId: "venue-123",
      email: "Jane@Example.com",
      phone: "+1-555-999-1234",
      name: "Jane Smith",
      notes: null,
      visitCount: 7,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "jane@example.com");

    expect(prisma.guest.findFirst).toHaveBeenCalledWith({
      where: { venueId: "venue-123", email: { equals: "jane@example.com", mode: "insensitive" } },
    });
    expect(result).toEqual({
      recognized: true,
      firstName: "Jane",
      visitCount: 7,
      hasPreferences: false,
    });
  });

  it("returns { recognized: false } for unknown email", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(null as never);

    const result = await recognizeGuest("venue-123", "unknown@example.com");

    expect(result).toEqual({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
    });
  });

  it("returns hasPreferences true when guest has tags", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-2",
      venueId: "venue-123",
      email: "vip@example.com",
      phone: null,
      name: "VIP Guest",
      notes: "Prefers corner table",
      visitCount: 12,
      lifetimeSpend: null,
      tags: ["VIP", "window-seat"],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "vip@example.com");

    expect(result).toEqual({
      recognized: true,
      firstName: "VIP",
      visitCount: 12,
      hasPreferences: true,
    });
  });

  it("returns hasPreferences true when guest has notes", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-3",
      venueId: "venue-123",
      email: "noted@example.com",
      phone: "+1-555-000-0000",
      name: "Noted Person",
      notes: "Allergic to peanuts",
      visitCount: 3,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "noted@example.com");

    expect(result).toEqual({
      recognized: true,
      firstName: "Noted",
      visitCount: 3,
      hasPreferences: true,
    });
  });

  it("handles guest with no last visit", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-4",
      venueId: "venue-123",
      email: "new@example.com",
      phone: null,
      name: "New Guest",
      notes: null,
      visitCount: 0,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "new@example.com");

    expect(result).toEqual({
      recognized: true,
      firstName: "New",
      visitCount: 0,
      hasPreferences: false,
    });
  });

  it("never exposes sensitive data (id, phone, notes, lifetimeSpend, tags, email)", async () => {
    vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-5",
      venueId: "venue-123",
      email: "secret@example.com",
      phone: "+1-555-111-2222",
      name: "Secret Person",
      notes: "Internal notes",
      visitCount: 2,
      lifetimeSpend: 1500,
      tags: ["VIP"],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await recognizeGuest("venue-123", "secret@example.com");

    // Should NOT have these fields
    expect(result).not.toHaveProperty("id");
    expect(result).not.toHaveProperty("email");
    expect(result).not.toHaveProperty("phone");
    expect(result).not.toHaveProperty("notes");
    expect(result).not.toHaveProperty("lifetimeSpend");
    expect(result).not.toHaveProperty("tags");
    expect(result).not.toHaveProperty("venueId");
    // lastVisit is a precise, unauthenticated-disclosable date the booking
    // widget never reads — dropped from the public response entirely.
    expect(result).not.toHaveProperty("lastVisit");
    expect(result).not.toHaveProperty("siblingRecognition");
  });

  it("includes consented sibling Regulars/dietary summary for an unknown guest at a sister venue", async () => {
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(null as never);
    vi.mocked(lookupSiblingGroupRecognition).mockResolvedValueOnce({
      regularsClub: true,
      dietaryRestrictions: ["Vegan"],
    });

    const result = await recognizeGuest("venue-b", "alice@example.com");

    expect(result).toEqual({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
      siblingRecognition: {
        regularsClub: true,
        dietaryRestrictions: ["Vegan"],
      },
    });
  });

  it("attaches consented sibling summary alongside local recognition", async () => {
    vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
      id: "guest-1",
      venueId: "venue-b",
      email: "alice@example.com",
      phone: null,
      name: "Alice Doe",
      notes: null,
      visitCount: 2,
      lifetimeSpend: null,
      tags: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    vi.mocked(lookupSiblingGroupRecognition).mockResolvedValueOnce({
      regularsClub: false,
      dietaryRestrictions: ["Gluten-Free"],
    });

    const result = await recognizeGuest("venue-b", "alice@example.com");

    expect(result).toEqual({
      recognized: true,
      firstName: "Alice",
      visitCount: 2,
      hasPreferences: false,
      siblingRecognition: {
        regularsClub: false,
        dietaryRestrictions: ["Gluten-Free"],
      },
    });
  });
});
