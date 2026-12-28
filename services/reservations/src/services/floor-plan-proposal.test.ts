/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FloorPlanProposalRow } from "@mbe/types";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      floorPlan: { findFirst: vi.fn() },
      table: {
        findMany: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
      floorPlanSection: { findMany: vi.fn() },
      tableCombination: { updateMany: vi.fn() },
      reservation: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
      reservationHold: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
      $queryRaw: vi.fn(),
    },
  });
});

import { floorPlanProposalService } from "./floor-plan-proposal.js";
import { prisma } from "./database.js";

const VENUE_ID = "venue-1";
const PLAN_ID = "plan-1";
const NOW = new Date("2026-12-10T12:00:00Z");

function makeTable(id: string, name: string) {
  return {
    id,
    name,
    tableNumber: null,
    capacity: 4,
    minCovers: 1,
    maxCovers: 6,
    location: null,
    isActive: true,
    status: "AVAILABLE",
    priority: 0,
    venueId: VENUE_ID,
    floorPlanId: PLAN_ID,
    sectionId: null,
    shapeMetadata: { x: 0, y: 0, width: 80, height: 60, shape: "rectangle" },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe("floorPlanProposalService.propose removing tables", () => {
  const withHistory = makeTable("t1", "T1");
  const withoutHistory = makeTable("t2", "T2");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ archivedAt: null }]);
    vi.mocked(prisma.floorPlan.findFirst).mockResolvedValue({ venueId: VENUE_ID } as any);
    (vi.mocked(prisma.table.findMany) as any).mockImplementation(async (args: any) => {
      if (args?.where?.id?.in) return [withHistory, withoutHistory];
      if (args?.select?.id) {
        return [
          { id: withHistory.id, name: withHistory.name },
          { id: withoutHistory.id, name: withoutHistory.name },
        ];
      }
      return [{ name: withHistory.name }, { name: withoutHistory.name }];
    });
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([]);
    vi.mocked(prisma.reservationHold.findMany).mockResolvedValue([]);
    vi.mocked(prisma.reservation.groupBy).mockResolvedValue([
      { tableId: withHistory.id, _count: 1 },
    ] as any);
    vi.mocked(prisma.reservationHold.groupBy).mockResolvedValue([] as any);
  });

  const rows: FloorPlanProposalRow[] = [
    { op: "remove", tableId: withHistory.id, baseUpdatedAt: NOW.toISOString() },
    { op: "remove", tableId: withoutHistory.id, baseUpdatedAt: NOW.toISOString() },
  ];

  it("batches each table's booking history into one query per model, not one per table", async () => {
    const outcome = await floorPlanProposalService.propose(PLAN_ID, rows, { dryRun: false });

    expect(outcome.kind).toBe("ok");
    // The fix: one groupBy call covering every removed table, never a count per table.
    expect(prisma.reservation.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.reservationHold.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.reservation.count).not.toHaveBeenCalled();
    expect(prisma.reservationHold.count).not.toHaveBeenCalled();

    // Behavior is unchanged: history keeps and archives the table, no history deletes it.
    expect(prisma.table.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: withHistory.id },
        data: expect.objectContaining({ isActive: false, name: "T1 (archived)" }),
      })
    );
    const deleteManyArgs = vi.mocked(prisma.table.deleteMany).mock.calls[0]?.[0] as any;
    const deletedIds: string[] =
      deleteManyArgs?.where?.id?.in ??
      vi.mocked(prisma.table.delete).mock.calls.map((call: any) => call[0].where.id);
    expect(deletedIds).toContain(withoutHistory.id);
    expect(deletedIds).not.toContain(withHistory.id);
  });

  it("blocks removing a secondary table occupied by an upcoming combination booking", async () => {
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
      {
        id: "res-combo",
        tableId: withHistory.id,
        guestName: "Group Party",
        date: NOW,
        startTime: NOW,
        partySize: 6,
        combination: { members: [{ tableId: withHistory.id }, { tableId: withoutHistory.id }] },
      },
    ] as any);

    const outcome = await floorPlanProposalService.propose(
      PLAN_ID,
      [{ op: "remove", tableId: withoutHistory.id, baseUpdatedAt: NOW.toISOString() }],
      { dryRun: false }
    );

    expect(outcome).toEqual({
      kind: "blocked",
      blocked: [
        expect.objectContaining({
          tableId: withoutHistory.id,
          tableName: withoutHistory.name,
          reason: "has_upcoming",
          bookings: [expect.objectContaining({ reservationId: "res-combo" })],
        }),
      ],
    });
    expect(prisma.table.update).not.toHaveBeenCalled();
    expect(prisma.table.deleteMany).not.toHaveBeenCalled();
  });

  it("blocks removing a secondary table occupied by an active combination hold", async () => {
    vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([
      {
        tableId: withHistory.id,
        partySize: 6,
        combination: { members: [{ tableId: withHistory.id }, { tableId: withoutHistory.id }] },
      },
    ] as any);

    const outcome = await floorPlanProposalService.propose(
      PLAN_ID,
      [{ op: "remove", tableId: withoutHistory.id, baseUpdatedAt: NOW.toISOString() }],
      { dryRun: false }
    );

    expect(outcome).toEqual({
      kind: "blocked",
      blocked: [
        {
          tableId: withoutHistory.id,
          tableName: withoutHistory.name,
          reason: "being_booked",
          bookings: [],
        },
      ],
    });
    expect(prisma.reservationHold.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { tableId: { in: [withoutHistory.id] } },
            { combination: { members: { some: { tableId: { in: [withoutHistory.id] } } } } },
          ],
        }),
      })
    );
    expect(prisma.table.update).not.toHaveBeenCalled();
    expect(prisma.table.deleteMany).not.toHaveBeenCalled();
  });
});
