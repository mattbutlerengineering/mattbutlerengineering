import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockTx, committedRows, failOnTaskType } = vi.hoisted(() => {
  type SettingRow = {
    userId: string;
    venueId: string;
    taskType: string;
    level: string;
  };

  const committedRows = new Map<string, SettingRow>();
  let stagingRows: Map<string, SettingRow> | null = null;
  const failOnTaskType = { value: null as string | null };

  const keyOf = (userId: string, venueId: string, taskType: string) =>
    `${userId}::${venueId}::${taskType}`;

  const activeStore = () => stagingRows ?? committedRows;

  const findManyImpl = async ({
    where,
  }: {
    where: { userId: string; venueId: string };
    select?: { taskType: boolean; level: boolean };
  }) => {
    const store = activeStore();
    return [...store.values()]
      .filter((row) => row.userId === where.userId && row.venueId === where.venueId)
      .map((row) => ({ taskType: row.taskType, level: row.level }));
  };

  const upsertImpl = async ({
    where,
    create,
    update,
  }: {
    where: { userId_venueId_taskType: { userId: string; venueId: string; taskType: string } };
    create: SettingRow;
    update: { level: string };
  }) => {
    const { userId, venueId, taskType } = where.userId_venueId_taskType;
    if (failOnTaskType.value === taskType) {
      throw new Error(`db failure on ${taskType}`);
    }
    const store = activeStore();
    const key = keyOf(userId, venueId, taskType);
    const existing = store.get(key);
    const next: SettingRow = existing
      ? { ...existing, level: update.level }
      : {
          userId: create.userId,
          venueId: create.venueId,
          taskType: create.taskType,
          level: create.level,
        };
    store.set(key, next);
    return next;
  };

  const mockTx = {
    agentAutonomySetting: {
      findMany: vi.fn(findManyImpl),
      upsert: vi.fn(upsertImpl),
    },
  };

  const mockPrisma = {
    agentAutonomySetting: {
      findMany: vi.fn(findManyImpl),
      upsert: vi.fn(upsertImpl),
    },
    $transaction: vi.fn(async <T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> => {
      stagingRows = new Map([...committedRows.entries()].map(([k, v]) => [k, { ...v }]));
      try {
        const result = await fn(mockTx);
        committedRows.clear();
        for (const [k, v] of stagingRows.entries()) {
          committedRows.set(k, v);
        }
        return result;
      } finally {
        stagingRows = null;
      }
    }),
  };

  return { mockPrisma, mockTx, committedRows, failOnTaskType };
});

vi.mock("./database.js", () => ({
  prisma: mockPrisma,
}));

import { defaultAutonomySettings } from "./agent-autonomy-policy.js";
import {
  createMemoryAgentAutonomyRepository,
  prismaAgentAutonomyRepository,
} from "./agent-autonomy-repository.js";

describe("agent-autonomy-repository", () => {
  beforeEach(() => {
    committedRows.clear();
    failOnTaskType.value = null;
    vi.clearAllMocks();
  });

  describe("prismaAgentAutonomyRepository", () => {
    it("runs setMany upserts and post-write read inside a single transaction in sorted taskType order", async () => {
      const result = await prismaAgentAutonomyRepository.setMany("user_1", "venue_1", {
        settings: "confirm",
        availability: "observe",
        reservations: "propose",
      });

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockPrisma.agentAutonomySetting.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.agentAutonomySetting.findMany).not.toHaveBeenCalled();

      const upsertTasks = mockTx.agentAutonomySetting.upsert.mock.calls.map(
        (call) => call[0].where.userId_venueId_taskType.taskType
      );
      expect(upsertTasks).toEqual(["availability", "reservations", "settings"]);
      expect(mockTx.agentAutonomySetting.findMany).toHaveBeenCalledTimes(1);

      expect(result).toEqual({
        ...defaultAutonomySettings(),
        availability: "observe",
        reservations: "propose",
        settings: "confirm",
      });
    });

    it("rolls back cleanly when a mid-batch upsert fails", async () => {
      failOnTaskType.value = "reservations";

      await expect(
        prismaAgentAutonomyRepository.setMany("user_1", "venue_1", {
          availability: "observe",
          reservations: "confirm",
          settings: "confirm",
        })
      ).rejects.toThrow("db failure on reservations");

      expect(committedRows.size).toBe(0);
    });

    it("skips the transaction when no valid updates are provided", async () => {
      const result = await prismaAgentAutonomyRepository.setMany("user_1", "venue_1", {});

      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockPrisma.agentAutonomySetting.findMany).toHaveBeenCalledTimes(1);
      expect(result).toEqual(defaultAutonomySettings());
    });

    it("ignores unrecognized task types or levels from the database", async () => {
      committedRows.set("user_1::venue_1::reservations", {
        userId: "user_1",
        venueId: "venue_1",
        taskType: "reservations",
        level: "confirm",
      });
      committedRows.set("user_1::venue_1::billing", {
        userId: "user_1",
        venueId: "venue_1",
        taskType: "billing",
        level: "confirm",
      });
      committedRows.set("user_1::venue_1::menus", {
        userId: "user_1",
        venueId: "venue_1",
        taskType: "menus",
        level: "autonomous",
      });

      const result = await prismaAgentAutonomyRepository.get("user_1", "venue_1");

      expect(result).toEqual({
        ...defaultAutonomySettings(),
        reservations: "confirm",
      });
    });
  });

  describe("createMemoryAgentAutonomyRepository", () => {
    it("isolates state by (userId, venueId) and returns defensive copies", async () => {
      const repo = createMemoryAgentAutonomyRepository();
      await repo.setMany("user_1", "venue_1", { reservations: "confirm" });

      const first = await repo.get("user_1", "venue_1");
      expect(first.reservations).toBe("confirm");
      (first as Record<string, string>).reservations = "observe";

      expect((await repo.get("user_1", "venue_1")).reservations).toBe("confirm");
      expect(await repo.get("user_1", "venue_2")).toEqual(defaultAutonomySettings());
      expect(await repo.get("user_2", "venue_1")).toEqual(defaultAutonomySettings());
    });
  });
});
