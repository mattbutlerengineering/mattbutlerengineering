import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockBookSlot } = vi.hoisted(() => ({
  mockPrisma: {
    floorPlanSection: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    floorPlan: {
      findFirst: vi.fn(),
    },
    table: {
      findMany: vi.fn(),
    },
    reservation: {
      findMany: vi.fn(),
    },
    reservationHold: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    deposit: {
      findUnique: vi.fn(),
    },
    venue: {
      findUnique: vi.fn(),
    },
  },
  mockBookSlot: vi.fn(),
}));

vi.mock("./database.js", () => ({
  prisma: mockPrisma,
}));

vi.mock("./book-slot.js", () => ({
  bookSlot: mockBookSlot,
}));

vi.mock("./availability-snapshot.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const VenueNotFoundErrorCtor = actual.VenueNotFoundError as new (id: string) => Error;
  return {
    ...actual,
    loadAvailabilitySnapshot: vi.fn().mockRejectedValue(new VenueNotFoundErrorCtor("venue-1")),
  };
});

import { ENGINE_TABLE_SELECT } from "./bookable-tables.js";
import { floorPlanSectionService } from "./floor-plan-section.js";
import { availabilityService } from "./availability.js";
import { holdService } from "./hold.js";
import { confirmHold } from "./confirm-hold.js";

const NOW = new Date("2026-06-15T12:00:00.000Z");

describe("Section preference service layer (#10485)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ENGINE_TABLE_SELECT includes sectionId for snapshot engine tables", () => {
    expect(ENGINE_TABLE_SELECT).toMatchObject({
      id: true,
      name: true,
      capacity: true,
      minCovers: true,
      maxCovers: true,
      isActive: true,
      priority: true,
      sectionId: true,
    });
  });

  it("floorPlanSectionService.listPublicSelectable returns only guestSelectable sections on active non-archived plan", async () => {
    mockPrisma.floorPlanSection.findMany.mockResolvedValueOnce([
      { id: "sec-1", name: "Patio", color: "#2d8659", displayOrder: 0 },
      { id: "sec-2", name: "Window", color: "#4a6fa5", displayOrder: 2 },
    ]);

    const result = await floorPlanSectionService.listPublicSelectable("venue-1");

    expect(mockPrisma.floorPlanSection.findMany).toHaveBeenCalledWith({
      where: {
        venueId: "venue-1",
        guestSelectable: true,
        floorPlan: { isActive: true, archivedAt: null },
      },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, color: true, displayOrder: true },
    });
    expect(result).toEqual([
      { id: "sec-1", name: "Patio", color: "#2d8659", sortOrder: 0 },
      { id: "sec-2", name: "Window", color: "#4a6fa5", sortOrder: 2 },
    ]);
  });

  it("floorPlanSectionService.isPublicSelectableSection checks venue, active non-archived plan, and guestSelectable", async () => {
    mockPrisma.floorPlanSection.findFirst.mockResolvedValueOnce({ id: "sec-1" });
    expect(await floorPlanSectionService.isPublicSelectableSection("venue-1", "sec-1")).toBe(true);
    expect(mockPrisma.floorPlanSection.findFirst).toHaveBeenCalledWith({
      where: {
        id: "sec-1",
        venueId: "venue-1",
        guestSelectable: true,
        floorPlan: { isActive: true, archivedAt: null },
      },
      select: { id: true },
    });

    mockPrisma.floorPlanSection.findFirst.mockResolvedValueOnce(null);
    expect(await floorPlanSectionService.isPublicSelectableSection("venue-1", "sec-other")).toBe(
      false
    );
  });

  it("floorPlanSectionService.create and update persist and return guestSelectable", async () => {
    mockPrisma.floorPlan.findFirst.mockResolvedValueOnce({ id: "fp-1" });
    mockPrisma.floorPlanSection.create.mockResolvedValueOnce({
      id: "sec-1",
      venueId: "venue-1",
      floorPlanId: "fp-1",
      name: "Patio",
      color: "#2d8659",
      displayOrder: 0,
      floorMaterial: null,
      guestSelectable: true,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const created = await floorPlanSectionService.create("venue-1", {
      floorPlanId: "fp-1",
      name: "Patio",
      guestSelectable: true,
    });
    expect(created?.guestSelectable).toBe(true);

    mockPrisma.floorPlanSection.updateMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.floorPlanSection.findFirst.mockResolvedValueOnce({
      id: "sec-1",
      venueId: "venue-1",
      floorPlanId: "fp-1",
      name: "Patio",
      color: "#2d8659",
      displayOrder: 0,
      floorMaterial: null,
      guestSelectable: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const updated = await floorPlanSectionService.update("venue-1", "sec-1", {
      guestSelectable: false,
    });
    expect(updated?.guestSelectable).toBe(false);
  });

  it("availabilityService.findBestTable auto-picks strictly inside sectionId", async () => {
    mockPrisma.table.findMany.mockResolvedValueOnce([
      {
        id: "main-1",
        name: "Main 1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 10,
        sectionId: "sec-main",
        upgradeFeeCents: null,
      },
      {
        id: "patio-1",
        name: "Patio 1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
        sectionId: "sec-patio",
        upgradeFeeCents: null,
      },
    ]);
    mockPrisma.reservation.findMany.mockResolvedValueOnce([]);
    mockPrisma.reservationHold.findMany.mockResolvedValueOnce([]);

    const picked = await availabilityService.findBestTable(
      "venue-1",
      "2026-06-15",
      new Date("2026-06-15T18:00:00.000Z"),
      new Date("2026-06-15T19:30:00.000Z"),
      2,
      "sec-patio"
    );

    expect(picked?.id).toBe("patio-1");
  });

  it("holdService.create passes sectionId to gate and persists preferredSectionId", async () => {
    const futureDate = "2099-06-15";
    const startTime = `${futureDate}T18:00:00.000Z`;
    mockPrisma.venue.findUnique.mockResolvedValueOnce({
      id: "venue-1",
      ianaTimezone: "UTC",
      settings: null,
    });
    mockPrisma.reservation.findMany.mockResolvedValue([]);
    mockPrisma.reservationHold.findMany.mockResolvedValue([]);
    mockPrisma.table.findMany.mockResolvedValueOnce([
      {
        id: "main-1",
        name: "Main 1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 10,
        sectionId: "sec-main",
        upgradeFeeCents: null,
      },
      {
        id: "patio-1",
        name: "Patio 1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
        sectionId: "sec-patio",
        upgradeFeeCents: null,
      },
    ]);

    const createdHoldData: Record<string, unknown>[] = [];
    mockBookSlot.mockImplementationOnce(async (intent) => {
      const tx = {
        reservationHold: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          create: vi.fn().mockImplementation(async ({ data }) => {
            createdHoldData.push(data);
            return {
              id: "hold-1",
              ...data,
              createdAt: NOW,
            };
          }),
        },
      };
      const value = await intent.write(tx, {});
      return { ok: true, value };
    });

    vi.spyOn(availabilityService, "turnMinutes").mockResolvedValueOnce(90);
    const result = await holdService.create(
      {
        venueId: "venue-1",
        date: futureDate,
        time: startTime,
        partySize: 2,
        sectionId: "sec-patio",
      },
      "sess-1"
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.hold.tableId).toBe("patio-1");
      expect(result.hold.preferredSectionId).toBe("sec-patio");
    }
    expect(mockBookSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        tableId: "patio-1",
        gate: expect.objectContaining({ channel: "online", sectionId: "sec-patio" }),
      })
    );
    expect(createdHoldData[0]).toMatchObject({
      tableId: "patio-1",
      preferredSectionId: "sec-patio",
    });
  });

  it("confirmHold re-checks with hold.preferredSectionId and saves Reservation.preferredSectionId", async () => {
    const start = new Date("2099-06-15T18:00:00.000Z");
    const end = new Date("2099-06-15T19:30:00.000Z");
    mockPrisma.reservationHold.findUnique.mockResolvedValueOnce({
      id: "hold-1",
      venueId: "venue-1",
      tableId: "patio-1",
      preferredSectionId: "sec-patio",
      combinationId: null,
      combination: null,
      date: new Date("2099-06-15"),
      startTime: start,
      endTime: end,
      partySize: 2,
      sessionId: "sess-1",
      expiresAt: new Date("2099-06-15T12:10:00.000Z"),
      createdAt: NOW,
      memberWindow: false,
      upgradeFeeCents: null,
      experience: null,
    });
    mockPrisma.deposit.findUnique.mockResolvedValueOnce(null);

    const createdResData: Record<string, unknown>[] = [];
    mockBookSlot.mockImplementationOnce(async (intent) => {
      const tx = {
        reservation: {
          create: vi.fn().mockImplementation(async ({ data }) => {
            createdResData.push(data);
            return {
              id: "res-1",
              ...data,
              cancellationReason: null,
              cancellationNote: null,
              table: undefined,
              guest: null,
              createdAt: NOW,
              updatedAt: NOW,
            };
          }),
        },
        reservationEvent: { create: vi.fn().mockResolvedValue({ id: "ev-1" }) },
        reservationHold: { delete: vi.fn().mockResolvedValue({ id: "hold-1" }) },
      };
      const value = await intent.write(tx, {});
      return { ok: true, value };
    });

    const result = await confirmHold({
      holdId: "hold-1",
      sessionId: "sess-1",
      venueId: "venue-1",
      guestDetails: { guestName: "Ada", guestEmail: "ada@example.com" },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.reservation.preferredSectionId).toBe("sec-patio");
    }
    expect(mockBookSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        gate: expect.objectContaining({ channel: "online", sectionId: "sec-patio" }),
      })
    );
    expect(createdResData[0]).toMatchObject({ preferredSectionId: "sec-patio" });
  });
});
