import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn().mockResolvedValue(null) },
      guest: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        count: vi.fn(),
      },
      $queryRaw: vi.fn(),
      $transaction: vi.fn(),
    },
  });
});

vi.mock("./guest-old-phone.js", () => ({
  findGuestIdByOldPhone: vi.fn().mockResolvedValue(null),
}));

import { guestService } from "./guest.js";
import { prisma } from "./database.js";

const row = {
  id: "g1",
  venueId: "v1",
  email: null,
  phone: "+15551234567",
  name: "Ada",
  notes: null,
  tags: null,
  dietaryRestrictions: null,
  visitCount: 0,
  noShowCount: 0,
  lastVisit: null,
  lastNoShow: null,
  lifetimeSpend: null,
  communicationPreference: "email",
  marketingOptIn: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
  // The accented-name lookup a search makes; guest-search.integration.test.ts covers it.
  vi.mocked(prisma.$transaction).mockImplementation((async (
    work: (tx: unknown) => Promise<unknown>
  ) =>
    work({
      $executeRaw: vi.fn(),
      $executeRawUnsafe: vi.fn(),
      $queryRaw: vi.fn(async () => []),
    })) as never);
});

describe("guest phone normalisation (#14279)", () => {
  it("findByPhone looks up the normalised number", async () => {
    vi.mocked(prisma.guest.findUnique).mockResolvedValue(row as never);
    await guestService.findByPhone("v1", "+1 (555) 123-4567");
    expect(prisma.guest.findUnique).toHaveBeenCalledWith({
      where: { venueId_phone: { venueId: "v1", phone: "+15551234567" } },
    });
  });

  it("create stores the normalised number", async () => {
    vi.mocked(prisma.guest.create).mockResolvedValue(row as never);
    await guestService.create({ venueId: "v1", name: "Ada", phone: "+1 (555) 123-4567" } as never);
    expect(vi.mocked(prisma.guest.create).mock.calls[0]?.[0].data.phone).toBe("+15551234567");
  });

  it("findOrCreate matches and stores the normalised number", async () => {
    vi.mocked(prisma.guest.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.guest.create).mockResolvedValue(row as never);
    await guestService.findOrCreate("v1", { name: "Ada", phone: "+1 555-123-4567" });
    expect(prisma.guest.findUnique).toHaveBeenCalledWith({
      where: { venueId_phone: { venueId: "v1", phone: "+15551234567" } },
    });
    expect(vi.mocked(prisma.guest.create).mock.calls[0]?.[0].data.phone).toBe("+15551234567");
  });

  it("update stores the normalised number and keeps null as null", async () => {
    vi.mocked(prisma.guest.update).mockResolvedValue(row as never);
    await guestService.update("g1", { phone: "(555) 123-4567" });
    expect(vi.mocked(prisma.guest.update).mock.calls[0]?.[0].data.phone).toBe("5551234567");
    await guestService.update("g1", { phone: null });
    expect(vi.mocked(prisma.guest.update).mock.calls[1]?.[0].data.phone).toBeNull();
  });

  it("search matches a phone typed in any format by its digits", async () => {
    vi.mocked(prisma.guest.findMany).mockResolvedValue([]);
    vi.mocked(prisma.guest.count).mockResolvedValue(0);
    await guestService.search({ venueId: "v1", query: "(555) 123" } as never);
    const where = JSON.stringify(vi.mocked(prisma.guest.findMany).mock.calls[0]?.[0]);
    expect(where).toContain('"phone":{"contains":"555123"}');
  });

  it("search ignores incidental digits in a short query", async () => {
    vi.mocked(prisma.guest.findMany).mockResolvedValue([]);
    vi.mocked(prisma.guest.count).mockResolvedValue(0);
    await guestService.search({ venueId: "v1", query: "table 4" } as never);
    const where = JSON.stringify(vi.mocked(prisma.guest.findMany).mock.calls[0]?.[0]);
    expect(where).not.toContain('"phone":{"contains":"4"}');
  });

  it("findOrCreate merge path never writes a raw phone over a stored one", async () => {
    const stored = { ...row, email: "a@b.c", phone: "5551234567" };
    vi.mocked(prisma.guest.findFirst).mockResolvedValue(stored as never);
    vi.mocked(prisma.guest.update).mockResolvedValue(stored as never);
    await guestService.findOrCreate("v1", { name: "Ada", email: "a@b.c", phone: "(555) 123-4567" });
    for (const call of vi.mocked(prisma.guest.update).mock.calls) {
      expect(call[0].data.phone === undefined || call[0].data.phone === "5551234567").toBe(true);
    }
  });
});
