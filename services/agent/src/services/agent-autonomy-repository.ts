import { prisma } from "./database.js";
import {
  AUTONOMY_LIVE_LEVELS,
  AUTONOMY_TASK_TYPES,
  defaultAutonomySettings,
  type AutonomyLiveLevel,
  type AutonomySettingsMap,
  type AutonomyTaskType,
} from "./agent-autonomy-policy.js";

export interface AgentAutonomyRepository {
  get(userId: string, venueId: string): Promise<AutonomySettingsMap>;
  setMany(
    userId: string,
    venueId: string,
    updates: Partial<Record<AutonomyTaskType, AutonomyLiveLevel>>
  ): Promise<AutonomySettingsMap>;
}

const VALID_TASKS = new Set<string>(AUTONOMY_TASK_TYPES);
const VALID_LEVELS = new Set<string>(AUTONOMY_LIVE_LEVELS);

function mergeRows(
  rows: ReadonlyArray<{ readonly taskType: string; readonly level: string }>
): AutonomySettingsMap {
  const next: Record<AutonomyTaskType, AutonomyLiveLevel> = { ...defaultAutonomySettings() };
  for (const row of rows) {
    if (VALID_TASKS.has(row.taskType) && VALID_LEVELS.has(row.level)) {
      next[row.taskType as AutonomyTaskType] = row.level as AutonomyLiveLevel;
    }
  }
  return next;
}

export const prismaAgentAutonomyRepository: AgentAutonomyRepository = {
  async get(userId, venueId) {
    const rows = await prisma.agentAutonomySetting.findMany({
      where: { userId, venueId },
      select: { taskType: true, level: true },
    });
    return mergeRows(rows);
  },

  async setMany(userId, venueId, updates) {
    const entries = Object.entries(updates)
      .filter(
        (entry): entry is [AutonomyTaskType, AutonomyLiveLevel] =>
          entry[1] !== undefined && VALID_TASKS.has(entry[0]) && VALID_LEVELS.has(entry[1])
      )
      .sort(([a], [b]) => a.localeCompare(b));

    if (entries.length === 0) {
      return this.get(userId, venueId);
    }

    return prisma.$transaction(async (tx) => {
      for (const [taskType, level] of entries) {
        await tx.agentAutonomySetting.upsert({
          where: { userId_venueId_taskType: { userId, venueId, taskType } },
          create: { userId, venueId, taskType, level },
          update: { level },
        });
      }
      const rows = await tx.agentAutonomySetting.findMany({
        where: { userId, venueId },
        select: { taskType: true, level: true },
      });
      return mergeRows(rows);
    });
  },
};

/** In-memory repository for unit and route tests. */
export function createMemoryAgentAutonomyRepository(): AgentAutonomyRepository {
  const store = new Map<string, Record<AutonomyTaskType, AutonomyLiveLevel>>();
  const keyOf = (userId: string, venueId: string) => `${userId}::${venueId}`;

  return {
    async get(userId, venueId) {
      return { ...(store.get(keyOf(userId, venueId)) ?? defaultAutonomySettings()) };
    },

    async setMany(userId, venueId, updates) {
      const current = { ...(store.get(keyOf(userId, venueId)) ?? defaultAutonomySettings()) };
      for (const [taskType, level] of Object.entries(updates)) {
        if (level && VALID_TASKS.has(taskType) && VALID_LEVELS.has(level)) {
          current[taskType as AutonomyTaskType] = level;
        }
      }
      store.set(keyOf(userId, venueId), current);
      return { ...current };
    },
  };
}
