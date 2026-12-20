import { afterEach, describe, expect, it, vi } from "vitest";
import { assertResolvedDayEquality } from "@mbe/availability";
import type { AvailabilityConfigV2, DateRule } from "@mbe/types";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";

vi.mock("./database.js", () => ({
  prisma: {},
  db: { prisma: {} },
}));

vi.mock("./lapsed-guest-cron.js", () => ({
  getAllVenueIds: vi.fn(),
}));

import {
  FOLD_MIGRATION_ACTOR,
  foldVenue,
  projectV2ToV1,
  rollbackVenueToV1,
  type FoldVenueOutcome,
} from "./availability-fold-migration.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { loadAvailabilitySnapshotV2 } from "./availability-snapshot-v2.js";
import { commitSave } from "./availability-commit.js";
import { createClosure, reopenClosure } from "./closure-command.js";
import { setTonight, endTonight } from "./tonight-command.js";
import { materialiseSectionBlocks } from "./section-closure-materialise.js";
import { runFoldMigration } from "../scripts/fold-availability-config.js";
import { runFoldRollback } from "../scripts/fold-rollback-to-v1.js";
import { getAllVenueIds } from "./lapsed-guest-cron.js";
import {
  flushShadowTallies,
  resetShadowTallies,
  setShadowRollupPersister,
  type ShadowRollupDelta,
} from "./shadow-summary.js";

const NOW = new Date("2026-11-01T18:00:00.000Z");
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface InMemoryVenueDb {
  venue: {
    id: string;
    ianaTimezone: string;
    settings: unknown;
    operatingHours: unknown;
    availabilityVersion: number;
    hostEmergencyClose: boolean;
  } | null;
  tables: Array<{
    id: string;
    venueId: string;
    name: string;
    capacity: number;
    minCovers: number;
    maxCovers: number | null;
    isActive: boolean;
    priority: number;
    sectionId?: string | null;
  }>;
  sections: Array<{
    id: string;
    venueId: string;
    name: string;
    tableIds: string[];
  }>;
  reservations: Array<{
    id: string;
    venueId: string;
    tableId: string;
    date: Date;
    startTime: Date;
    endTime: Date;
    partySize: number;
    status: string;
    guestName: string;
  }>;
  schedules: Record<string, unknown>[];
  venueServices: Record<string, unknown>[];
  scheduleServices: Record<string, unknown>[];
  scheduleAssignments: Record<string, unknown>[];
  dateRules: Record<string, unknown>[];
  dateRuleTables: Array<{ dateRuleId: string; tableId: string; venueId: string }>;
  closureOutcomes: Array<{
    id: string;
    venueId: string;
    dateRuleId: string;
    dateExceptionId: string | null;
    availabilityBlockId: string | null;
    reservationId: string;
    action: string;
  }>;
  availabilityChanges: Record<string, unknown>[];
  // V2 tables
  weeklySchedules: Record<string, unknown>[];
  weeklyScheduleServices: Record<string, unknown>[];
  dateExceptions: Record<string, unknown>[];
  availabilityBlocks: Record<string, unknown>[];
  availabilityBlockTables: Array<{ blockId: string; tableId: string; venueId: string }>;
}

function normalizeDbRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v === Prisma.DbNull || v === Prisma.JsonNull ? null : v;
  }
  return out;
}

function cloneDb(db: InMemoryVenueDb): InMemoryVenueDb {
  return structuredClone(db);
}

function baseDb(patch: Partial<InMemoryVenueDb> = {}): InMemoryVenueDb {
  return {
    venue: {
      id: "v1",
      ianaTimezone: "UTC",
      settings: { slotIntervalMinutes: 30, maxPartySize: 8 },
      operatingHours: null,
      availabilityVersion: 3,
      hostEmergencyClose: false,
    },
    tables: [
      {
        id: "t1",
        venueId: "v1",
        name: "T1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
        sectionId: "sec-patio",
      },
      {
        id: "t2",
        venueId: "v1",
        name: "T2",
        capacity: 6,
        minCovers: 2,
        maxCovers: 6,
        isActive: true,
        priority: 2,
        sectionId: null,
      },
    ],
    sections: [{ id: "sec-patio", venueId: "v1", name: "Patio", tableIds: ["t1"] }],
    reservations: [
      {
        id: "res-1",
        venueId: "v1",
        tableId: "t1",
        date: d("2026-11-15"),
        startTime: new Date("2026-11-15T18:00:00.000Z"),
        endTime: new Date("2026-11-15T19:30:00.000Z"),
        partySize: 2,
        status: "CANCELLED",
        guestName: "Alice",
      },
      {
        id: "res-2",
        venueId: "v1",
        tableId: "t2",
        date: d("2026-11-20"),
        startTime: new Date("2026-11-20T18:00:00.000Z"),
        endTime: new Date("2026-11-20T19:30:00.000Z"),
        partySize: 2,
        status: "CANCELLED",
        guestName: "Bob",
      },
    ],
    schedules: [
      {
        id: "sch-reg",
        venueId: "v1",
        name: "Regular",
        kind: "regular",
        isRegular: true,
        archivedAt: null,
      },
    ],
    venueServices: [
      {
        id: "vs-dinner",
        venueId: "v1",
        name: "Dinner",
        position: 0,
        archivedAt: null,
      },
    ],
    scheduleServices: [
      {
        id: "ss-1",
        venueId: "v1",
        scheduleId: "sch-reg",
        venueServiceId: "vs-dinner",
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1320,
        seating: { version: 1, interval: 30 },
        bookingTypes: ["online", "phone"],
        weekdays: [],
        dayHours: { version: 1, sets: [] },
        rules: { version: 1, bufferMinutes: 15 },
      },
    ],
    scheduleAssignments: [
      {
        id: "as-1",
        venueId: "v1",
        scheduleId: "sch-reg",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        startsOn: null,
        endsOn: null,
        precedence: 0,
      },
    ],
    dateRules: [],
    dateRuleTables: [],
    closureOutcomes: [],
    availabilityChanges: [],
    weeklySchedules: [],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...patch,
  };
}

/**
 * Transactional in-memory Prisma double that actually rolls back on thrown errors!
 */
function createFakePrisma(state: InMemoryVenueDb) {
  const v2Calls: string[] = [];

  const buildTx = (working: InMemoryVenueDb) => {
    const enrichRule = (r: Record<string, unknown>) => {
      const ruleId = r["id"] as string;
      const sectionId = (r["sectionId"] as string | null | undefined) ?? null;
      const sec = sectionId ? working.sections.find((s) => s.id === sectionId) : null;
      return {
        ...r,
        tables: working.dateRuleTables
          .filter((jt) => jt.dateRuleId === ruleId)
          .map((jt) => ({ tableId: jt.tableId })),
        section: sec ? { tables: sec.tableIds.map((id) => ({ id })) } : null,
      };
    };

    const enrichBlock = (b: Record<string, unknown>) => {
      const blockId = b["id"] as string;
      const sectionId = (b["sectionId"] as string | null | undefined) ?? null;
      const sec = sectionId ? working.sections.find((s) => s.id === sectionId) : null;
      return {
        ...b,
        tables: working.availabilityBlockTables
          .filter((jt) => jt.blockId === blockId)
          .map((jt) => ({ tableId: jt.tableId })),
        section: sec ? { tables: sec.tableIds.map((id) => ({ id })) } : null,
      };
    };

    const matchesDateFilter = (
      row: Record<string, unknown>,
      where?: Record<string, unknown>
    ): boolean => {
      if (!where) return true;
      if ("deletedAt" in where) {
        if (where["deletedAt"] === null && row["deletedAt"] != null) return false;
        if (
          typeof where["deletedAt"] === "object" &&
          where["deletedAt"] !== null &&
          "not" in where["deletedAt"] &&
          (where["deletedAt"] as { not: unknown }).not === null &&
          row["deletedAt"] == null
        ) {
          return false;
        }
      }
      if (where["id"] && typeof where["id"] === "object" && "in" in where["id"]) {
        const ids = (where["id"] as { in: string[] }).in;
        if (!ids.includes(row["id"] as string)) return false;
      }
      if (
        where["startsOn"] &&
        typeof where["startsOn"] === "object" &&
        "lte" in where["startsOn"]
      ) {
        const lte = (where["startsOn"] as { lte: Date }).lte;
        if ((row["startsOn"] as Date).getTime() > lte.getTime()) return false;
      }
      if (Array.isArray(where["OR"])) {
        const matched = (where["OR"] as Record<string, unknown>[]).some((clause) => {
          if ("endsOn" in clause && clause["endsOn"] === null) return row["endsOn"] == null;
          if (
            clause["endsOn"] &&
            typeof clause["endsOn"] === "object" &&
            "gte" in clause["endsOn"]
          ) {
            const gte = (clause["endsOn"] as { gte: Date }).gte;
            return row["endsOn"] != null && (row["endsOn"] as Date).getTime() >= gte.getTime();
          }
          return true;
        });
        if (!matched) return false;
      }
      return true;
    };

    return {
      $executeRaw: vi.fn(async () => 1),
      $executeRawUnsafe: vi.fn(async () => 0),
      venue: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          working.venue && working.venue.id === where.id ? { ...working.venue } : null
        ),
        updateMany: vi.fn(
          async ({
            where,
          }: {
            where: { id: string; availabilityVersion?: number };
            data: Record<string, unknown>;
          }) => {
            if (!working.venue || working.venue.id !== where.id) return { count: 0 };
            if (
              where.availabilityVersion !== undefined &&
              working.venue.availabilityVersion !== where.availabilityVersion
            ) {
              return { count: 0 };
            }
            working.venue.availabilityVersion += 1;
            return { count: 1 };
          }
        ),
        update: vi.fn(
          async ({
            data,
          }: {
            where: { id: string };
            data: { availabilityVersion?: unknown; operatingHours?: unknown };
          }) => {
            if (working.venue && data.availabilityVersion) {
              working.venue.availabilityVersion += 1;
            }
            if (working.venue && "operatingHours" in data) {
              working.venue.operatingHours = data.operatingHours;
            }
            return { availabilityVersion: working.venue?.availabilityVersion ?? 0 };
          }
        ),
      },
      table: {
        findMany: vi.fn(async () => working.tables.map((t) => ({ ...t }))),
      },
      floorPlanSection: {
        findMany: vi.fn(async () =>
          working.sections.map((s) => ({
            id: s.id,
            name: s.name,
            tables: s.tableIds.map((id) => ({ id })),
          }))
        ),
      },
      reservation: {
        findMany: vi.fn(async () =>
          working.reservations
            .filter((r) => !["CANCELLED", "NO_SHOW", "COMPLETED"].includes(r.status))
            .map((r) => ({ ...r, combination: null }))
        ),
      },
      reservationHold: {
        findMany: vi.fn(async () => []),
      },
      reservationEvent: {
        createMany: vi.fn(async () => ({ count: 0 })),
      },
      schedule: {
        findMany: vi.fn(async () => working.schedules.map((s) => ({ ...s }))),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          working.schedules.push({ ...data });
          return data;
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          for (const row of data) working.schedules.push({ ...row });
          return { count: data.length };
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            working.schedules = working.schedules.map((s) =>
              s["id"] === where.id ? { ...s, ...data } : s
            );
          }
        ),
        upsert: vi.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { id: string };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            const idx = working.schedules.findIndex((s) => s["id"] === where.id);
            if (idx >= 0) working.schedules[idx] = { ...working.schedules[idx], ...update };
            else working.schedules.push({ ...create });
          }
        ),
        deleteMany: vi.fn(async () => {
          const count = working.schedules.length;
          working.schedules = [];
          return { count };
        }),
      },
      venueService: {
        findMany: vi.fn(async () => working.venueServices.map((s) => ({ ...s }))),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          working.venueServices.push({ ...data });
          return data;
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          for (const row of data) working.venueServices.push({ ...row });
          return { count: data.length };
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            working.venueServices = working.venueServices.map((s) =>
              s["id"] === where.id ? { ...s, ...data } : s
            );
          }
        ),
      },
      scheduleService: {
        findMany: vi.fn(async () => working.scheduleServices.map((s) => ({ ...s }))),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          working.scheduleServices.push({ ...data });
          return data;
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          for (const row of data) working.scheduleServices.push({ ...row });
          return { count: data.length };
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            working.scheduleServices = working.scheduleServices.map((s) =>
              s["id"] === where.id ? { ...s, ...data } : s
            );
          }
        ),
        deleteMany: vi.fn(async ({ where }: { where?: { id?: { in: string[] } } } = {}) => {
          if (where?.id?.in) {
            const set = new Set(where.id.in);
            working.scheduleServices = working.scheduleServices.filter(
              (s) => !set.has(s["id"] as string)
            );
          } else {
            working.scheduleServices = [];
          }
          return { count: 1 };
        }),
      },
      scheduleAssignment: {
        findMany: vi.fn(async () => working.scheduleAssignments.map((a) => ({ ...a }))),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          working.scheduleAssignments.push({ ...data });
          return data;
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          for (const row of data) working.scheduleAssignments.push({ ...row });
          return { count: data.length };
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            working.scheduleAssignments = working.scheduleAssignments.map((a) =>
              a["id"] === where.id ? { ...a, ...data } : a
            );
          }
        ),
        deleteMany: vi.fn(async ({ where }: { where?: { id?: { in: string[] } } } = {}) => {
          if (where?.id?.in) {
            const set = new Set(where.id.in);
            working.scheduleAssignments = working.scheduleAssignments.filter(
              (a) => !set.has(a["id"] as string)
            );
          } else {
            working.scheduleAssignments = [];
          }
          return { count: 1 };
        }),
      },
      dateRule: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
          working.dateRules.filter((r) => matchesDateFilter(r, where)).map(enrichRule)
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          working.dateRules.push(
            normalizeDbRow({
              deletedAt: null,
              createdAt: new Date(NOW.getTime() + working.dateRules.length),
              source: "manual",
              holidayKey: null,
              bookingOpensAt: null,
              ...data,
            })
          );
          return data;
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const norm = normalizeDbRow(data);
            working.dateRules = working.dateRules.map((r) =>
              r["id"] === where.id ? { ...r, ...norm } : r
            );
          }
        ),
        upsert: vi.fn(
          async ({
            where,
            create,
            update,
          }: {
            where: { id: string };
            create: Record<string, unknown>;
            update: Record<string, unknown>;
          }) => {
            const idx = working.dateRules.findIndex((r) => r["id"] === where.id);
            if (idx >= 0) {
              working.dateRules[idx] = { ...working.dateRules[idx], ...normalizeDbRow(update) };
            } else {
              working.dateRules.push(normalizeDbRow(create));
            }
          }
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where?: { id?: { in?: string[]; notIn?: string[] }; deletedAt?: unknown };
            data: Record<string, unknown>;
          }) => {
            let count = 0;
            working.dateRules = working.dateRules.map((r) => {
              const id = r["id"] as string;
              if (where?.id?.in && !where.id.in.includes(id)) return r;
              if (where?.id?.notIn && where.id.notIn.includes(id)) return r;
              if (where?.deletedAt === null && r["deletedAt"] != null) return r;
              count += 1;
              return { ...r, ...data };
            });
            return { count };
          }
        ),
      },
      dateRuleTable: {
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{ dateRuleId: string; tableId: string; venueId: string }>;
          }) => {
            working.dateRuleTables.push(...data);
            return { count: data.length };
          }
        ),
        deleteMany: vi.fn(async ({ where }: { where?: { dateRuleId?: string } } = {}) => {
          if (where?.dateRuleId) {
            working.dateRuleTables = working.dateRuleTables.filter(
              (jt) => jt.dateRuleId !== where.dateRuleId
            );
          } else {
            working.dateRuleTables = [];
          }
          return { count: 1 };
        }),
      },
      closureOutcome: {
        count: vi.fn(
          async ({ where }: { where?: { dateRuleId?: string } } = {}) =>
            working.closureOutcomes.filter((o) =>
              where?.dateRuleId ? o.dateRuleId === where.dateRuleId : true
            ).length
        ),
        findMany: vi.fn(async () =>
          working.closureOutcomes.map((o) => {
            const res = working.reservations.find((r) => r.id === o.reservationId);
            return {
              ...o,
              reservation: res ? { date: res.date } : { date: d("2026-11-15") },
            };
          })
        ),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          for (const row of data) {
            working.closureOutcomes.push({
              id: `co-${working.closureOutcomes.length + 1}`,
              venueId: row["venueId"] as string,
              dateRuleId: row["dateRuleId"] as string,
              dateExceptionId: null,
              availabilityBlockId: null,
              reservationId: row["reservationId"] as string,
              action: row["action"] as string,
            });
          }
          return { count: data.length };
        }),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where?: { id?: { in: string[] } };
            data: Partial<{ dateExceptionId: string | null; availabilityBlockId: string | null }>;
          }) => {
            let count = 0;
            working.closureOutcomes = working.closureOutcomes.map((o) => {
              if (where?.id?.in && !where.id.in.includes(o.id)) return o;
              count += 1;
              return { ...o, ...data };
            });
            return { count };
          }
        ),
      },
      availabilityChange: {
        findFirst: vi.fn(async () => working.availabilityChanges.at(-1) ?? null),
        findMany: vi.fn(async () => working.availabilityChanges),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id = `chg-${working.availabilityChanges.length + 1}`;
          working.availabilityChanges.push({ id, ...data });
          return { id };
        }),
      },
      // V2 delegates
      weeklySchedule: {
        count: vi.fn(
          async ({ where }: { where?: { isDefault?: boolean; archivedAt?: null } } = {}) => {
            v2Calls.push("weeklySchedule.count");
            return working.weeklySchedules.filter((ws) => {
              if (where?.isDefault !== undefined && ws["isDefault"] !== where.isDefault) {
                return false;
              }
              if (where?.archivedAt === null && ws["archivedAt"] != null) return false;
              return true;
            }).length;
          }
        ),
        findMany: vi.fn(async () => {
          v2Calls.push("weeklySchedule.findMany");
          return working.weeklySchedules.map((ws) => ({ ...ws }));
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          v2Calls.push("weeklySchedule.createMany");
          for (const row of data) working.weeklySchedules.push({ ...row });
          return { count: data.length };
        }),
        deleteMany: vi.fn(async () => {
          v2Calls.push("weeklySchedule.deleteMany");
          const count = working.weeklySchedules.length;
          working.weeklySchedules = [];
          return { count };
        }),
      },
      weeklyScheduleService: {
        findMany: vi.fn(async () => {
          v2Calls.push("weeklyScheduleService.findMany");
          return working.weeklyScheduleServices.map((s) => ({ ...s }));
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          v2Calls.push("weeklyScheduleService.createMany");
          for (const row of data) working.weeklyScheduleServices.push({ ...row });
          return { count: data.length };
        }),
        deleteMany: vi.fn(async () => {
          v2Calls.push("weeklyScheduleService.deleteMany");
          const count = working.weeklyScheduleServices.length;
          working.weeklyScheduleServices = [];
          return { count };
        }),
      },
      dateException: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
          v2Calls.push("dateException.findMany");
          return working.dateExceptions
            .filter((e) => matchesDateFilter(e, where))
            .map((e) => ({ ...e }));
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          v2Calls.push("dateException.createMany");
          for (const row of data) working.dateExceptions.push(normalizeDbRow(row));
          return { count: data.length };
        }),
        deleteMany: vi.fn(async () => {
          v2Calls.push("dateException.deleteMany");
          const count = working.dateExceptions.length;
          working.dateExceptions = [];
          return { count };
        }),
      },
      availabilityBlock: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
          v2Calls.push("availabilityBlock.findMany");
          return working.availabilityBlocks
            .filter((b) => matchesDateFilter(b, where))
            .map(enrichBlock);
        }),
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
          v2Calls.push("availabilityBlock.createMany");
          for (const row of data) working.availabilityBlocks.push(normalizeDbRow(row));
          return { count: data.length };
        }),
        deleteMany: vi.fn(async () => {
          v2Calls.push("availabilityBlock.deleteMany");
          const count = working.availabilityBlocks.length;
          working.availabilityBlocks = [];
          return { count };
        }),
      },
      availabilityBlockTable: {
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{ blockId: string; tableId: string; venueId: string }>;
          }) => {
            v2Calls.push("availabilityBlockTable.createMany");
            working.availabilityBlockTables.push(...data);
            return { count: data.length };
          }
        ),
        deleteMany: vi.fn(async () => {
          v2Calls.push("availabilityBlockTable.deleteMany");
          const count = working.availabilityBlockTables.length;
          working.availabilityBlockTables = [];
          return { count };
        }),
      },
    };
  };

  const rootTx = buildTx(state);
  const client = {
    ...rootTx,
    $transaction: async <T>(fn: (tx: ReturnType<typeof buildTx>) => Promise<T>): Promise<T> => {
      const working = cloneDb(state);
      const tx = buildTx(working);
      const result = await fn(tx);
      // Commit only if fn did not throw!
      Object.assign(state, working);
      return result;
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    tx: rootTx,
    v2Calls,
  };
}

afterEach(() => {
  delete process.env.AVAILABILITY_CONFIG_V2_READ;
  delete process.env.AVAILABILITY_CONFIG_V2_DUAL_WRITE;
  delete process.env.AVAILABILITY_CONFIG_V2_SHADOW;
});

describe("foldVenue (Stage 3 migration service)", () => {
  it("handles source='rows' in dry-run (writes nothing) and apply (persists V2 + verifies 368-day parity)", async () => {
    const state = baseDb({
      dateRules: [
        {
          id: "dr-closed-1",
          venueId: "v1",
          kind: "closure",
          targetKind: "venue",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: null,
          startsOn: d("2026-11-15"),
          endsOn: d("2026-11-15"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: null,
          source: "holiday",
          holidayKey: "thanksgiving",
          bookingOpensAt: null,
          guestMessage: "Closed for holiday",
          staffNote: "Holiday",
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-01"),
          deletedAt: null,
        },
        {
          id: "dr-sec-1",
          venueId: "v1",
          kind: "closure",
          targetKind: "tables",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: "sec-patio",
          startsOn: d("2026-11-18"),
          endsOn: d("2026-11-22"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: null,
          source: "manual",
          holidayKey: null,
          bookingOpensAt: null,
          guestMessage: null,
          staffNote: "Patio rain",
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-02"),
          deletedAt: null,
        },
      ],
    });
    const { prisma } = createFakePrisma(state);

    const dry = await foldVenue(prisma, "v1", {
      apply: false,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(dry.outcome).toBe("would_migrate");
    if (dry.outcome === "would_migrate") {
      expect(dry.source).toBe("rows");
      expect(dry.counts.weeklySchedules).toBe(1);
      expect(dry.counts.dateExceptions).toBe(1);
      expect(dry.counts.availabilityBlocks).toBe(1);
    }
    expect(state.weeklySchedules).toHaveLength(0);

    const applied = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(applied.outcome).toBe("migrated");
    expect(state.weeklySchedules).toHaveLength(1);
    expect(state.weeklyScheduleServices).toHaveLength(7);
    expect(state.dateExceptions.map((e) => e["id"])).toContain("dr-closed-1");
    expect(state.availabilityBlocks.map((b) => b["id"])).toContain("dr-sec-1");
    expect(state.availabilityBlocks[0]?.["targetKind"]).toBe("section");
    expect(state.availabilityBlockTables).toHaveLength(0);
  });

  it("handles source='legacy' via planVenueMigration and inserts missing VenueService rows", async () => {
    const state = baseDb({
      venue: {
        id: "v1",
        ianaTimezone: "UTC",
        settings: { slotIntervalMinutes: 30 },
        operatingHours: {
          monday: { open: "17:00", close: "22:00" },
          tuesday: { open: "17:00", close: "22:00" },
          wednesday: { open: "17:00", close: "22:00" },
          thursday: { open: "17:00", close: "22:00" },
          friday: { open: "17:00", close: "23:00" },
          saturday: { open: "17:00", close: "23:00" },
          sunday: { open: "17:00", close: "21:00", closed: true },
        },
        availabilityVersion: 0,
        hostEmergencyClose: false,
      },
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      scheduleAssignments: [],
    });
    const { prisma } = createFakePrisma(state);

    const res = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(res.outcome).toBe("migrated");
    if (res.outcome === "migrated") expect(res.source).toBe("legacy");
    expect(state.venueServices.length).toBeGreaterThan(0);
    expect(state.weeklySchedules).toHaveLength(1);
    expect(state.weeklyScheduleServices).toHaveLength(6); // Mon..Sat
  });

  it("handles source='empty' (leaves venue empty) and skips source='unreadable' with structured report", async () => {
    const emptyState = baseDb({
      venue: {
        id: "v1",
        ianaTimezone: "UTC",
        settings: null,
        operatingHours: null,
        availabilityVersion: 0,
        hostEmergencyClose: false,
      },
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      scheduleAssignments: [],
    });
    const { prisma: emptyPrisma } = createFakePrisma(emptyState);
    const emptyRes = await foldVenue(emptyPrisma, "v1", { apply: true, now: NOW });
    expect(emptyRes).toEqual({ venueId: "v1", outcome: "empty", source: "empty" });
    expect(emptyState.weeklySchedules).toHaveLength(0);

    const badState = baseDb({
      venue: {
        id: "v1",
        ianaTimezone: "UTC",
        settings: null,
        operatingHours: { version: 99, bogus: true },
        availabilityVersion: 0,
        hostEmergencyClose: false,
      },
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      scheduleAssignments: [],
    });
    const { prisma: badPrisma } = createFakePrisma(badState);
    const badRes = await foldVenue(badPrisma, "v1", { apply: true, now: NOW });
    expect(badRes.outcome).toBe("unreadable");
    if (badRes.outcome === "unreadable") {
      expect(badRes.source).toBe("unreadable");
      expect(badRes.reason).toBeTruthy();
    }
    expect(badState.weeklySchedules).toHaveLength(0);
  });

  it("preserves soft-deleted DateRule IDs referenced by ClosureOutcome and backfills dateExceptionId / availabilityBlockId", async () => {
    const state = baseDb({
      dateRules: [
        {
          id: "dr-live-closed",
          venueId: "v1",
          kind: "closure",
          targetKind: "venue",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: null,
          startsOn: d("2026-11-15"),
          endsOn: d("2026-11-15"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: null,
          source: "manual",
          holidayKey: null,
          bookingOpensAt: null,
          guestMessage: "Private event",
          staffNote: null,
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-01"),
          deletedAt: null,
        },
        {
          id: "dr-soft-deleted-block",
          venueId: "v1",
          kind: "closure",
          targetKind: "tables",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: null,
          startsOn: d("2026-11-20"),
          endsOn: d("2026-11-20"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: null,
          source: "manual",
          holidayKey: null,
          bookingOpensAt: null,
          guestMessage: "Old table closure",
          staffNote: null,
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-02"),
          deletedAt: new Date("2026-10-15T12:00:00.000Z"),
        },
      ],
      dateRuleTables: [{ dateRuleId: "dr-soft-deleted-block", tableId: "t2", venueId: "v1" }],
      closureOutcomes: [
        {
          id: "co-1",
          venueId: "v1",
          dateRuleId: "dr-live-closed",
          dateExceptionId: null,
          availabilityBlockId: null,
          reservationId: "res-1",
          action: "cancel",
        },
        {
          id: "co-2",
          venueId: "v1",
          dateRuleId: "dr-soft-deleted-block",
          dateExceptionId: null,
          availabilityBlockId: null,
          reservationId: "res-2",
          action: "cancel",
        },
      ],
    });
    const { prisma } = createFakePrisma(state);

    const res = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(res.outcome).toBe("migrated");
    expect(state.dateExceptions).toContainEqual(expect.objectContaining({ id: "dr-live-closed" }));
    expect(state.availabilityBlocks).toContainEqual(
      expect.objectContaining({
        id: "dr-soft-deleted-block",
        targetKind: "table",
        deletedAt: new Date("2026-10-15T12:00:00.000Z"),
      })
    );
    expect(state.closureOutcomes).toEqual([
      expect.objectContaining({
        id: "co-1",
        dateExceptionId: "dr-live-closed",
        availabilityBlockId: null,
      }),
      expect.objectContaining({
        id: "co-2",
        dateExceptionId: null,
        availabilityBlockId: "dr-soft-deleted-block",
      }),
    ]);
  });

  it("is idempotent (skips already-migrated venues) unless force=true", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);

    const first = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(first.outcome).toBe("migrated");

    const second = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(second).toEqual({ venueId: "v1", outcome: "already_migrated" });

    const forced = await foldVenue(prisma, "v1", {
      apply: true,
      force: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(forced.outcome).toBe("migrated");
  });

  it("rolls back the entire transaction when a post-write equality mismatch is detected", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);

    const res = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
      onBeforeVerify: async (tx) => {
        // Corrupt persisted V2 data inside the transaction before verification!
        await tx.dateException.createMany({
          data: [
            {
              id: "corrupt-closed",
              venueId: "v1",
              kind: "closed",
              startsOn: d("2026-11-10"),
              endsOn: d("2026-11-10"),
              scheduleId: null,
              services: Prisma.DbNull,
              pacingCap: null,
              bookingOpensAt: null,
              source: "manual",
              holidayKey: null,
              guestMessage: "Corrupted",
              staffNote: null,
              expiresAt: null,
              createdBy: FOLD_MIGRATION_ACTOR,
              createdAt: NOW,
              deletedAt: null,
            },
          ],
        });
      },
    });

    expect(res.outcome).toBe("mismatch");
    if (res.outcome === "mismatch") {
      expect(res.mismatches.length).toBeGreaterThan(0);
    }
    // Transaction rolled back: ZERO V2 rows committed!
    expect(state.weeklySchedules).toHaveLength(0);
    expect(state.weeklyScheduleServices).toHaveLength(0);
    expect(state.dateExceptions).toHaveLength(0);
  });

  it("backfills ClosureOutcome FKs onto the matching fragment when a DateRule splits into multiple DateExceptions", async () => {
    const state = baseDb({
      reservations: [
        {
          id: "res-before",
          venueId: "v1",
          tableId: "t1",
          date: d("2026-11-11"),
          startTime: new Date("2026-11-11T18:00:00.000Z"),
          endTime: new Date("2026-11-11T19:30:00.000Z"),
          partySize: 2,
          status: "CANCELLED",
          guestName: "Early",
        },
        {
          id: "res-after",
          venueId: "v1",
          tableId: "t1",
          date: d("2026-11-19"),
          startTime: new Date("2026-11-19T18:00:00.000Z"),
          endTime: new Date("2026-11-19T19:30:00.000Z"),
          partySize: 2,
          status: "CANCELLED",
          guestName: "Late",
        },
      ],
      dateRules: [
        {
          id: "dr-outer-closed",
          venueId: "v1",
          kind: "closure",
          targetKind: "venue",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: null,
          startsOn: d("2026-11-10"),
          endsOn: d("2026-11-20"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: null,
          source: "manual",
          holidayKey: null,
          bookingOpensAt: null,
          guestMessage: "Outer closure",
          staffNote: null,
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-01"),
          deletedAt: null,
        },
        {
          id: "dr-skip-mid",
          venueId: "v1",
          kind: "skip",
          targetKind: "venue",
          venueServiceId: null,
          bookingTypes: [],
          sectionId: null,
          startsOn: d("2026-11-15"),
          endsOn: d("2026-11-15"),
          repeat: null,
          window: null,
          payload: {},
          useScheduleId: null,
          seriesId: "dr-outer-closed",
          source: "manual",
          holidayKey: null,
          bookingOpensAt: null,
          guestMessage: null,
          staffNote: null,
          expiresAt: null,
          createdBy: "mgr-1",
          createdAt: d("2026-10-02"),
          deletedAt: null,
        },
      ],
      closureOutcomes: [
        {
          id: "co-before",
          venueId: "v1",
          dateRuleId: "dr-outer-closed",
          dateExceptionId: null,
          availabilityBlockId: null,
          reservationId: "res-before",
          action: "cancel",
        },
        {
          id: "co-after",
          venueId: "v1",
          dateRuleId: "dr-outer-closed",
          dateExceptionId: null,
          availabilityBlockId: null,
          reservationId: "res-after",
          action: "cancel",
        },
      ],
    });
    const { prisma } = createFakePrisma(state);

    const res = await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(res.outcome).toBe("migrated");
    expect(state.dateExceptions).toHaveLength(2);
    const firstFrag = state.dateExceptions.find(
      (e) => (e["startsOn"] as Date).toISOString().slice(0, 10) === "2026-11-10"
    );
    const secondFrag = state.dateExceptions.find(
      (e) => (e["startsOn"] as Date).toISOString().slice(0, 10) === "2026-11-16"
    );
    expect(firstFrag?.["id"]).toBe("dr-outer-closed");
    expect(secondFrag?.["id"]).toBeTruthy();
    expect(state.closureOutcomes).toEqual([
      expect.objectContaining({
        id: "co-before",
        dateExceptionId: firstFrag?.["id"],
        availabilityBlockId: null,
      }),
      expect.objectContaining({
        id: "co-after",
        dateExceptionId: secondFrag?.["id"],
        availabilityBlockId: null,
      }),
    ]);
  });
});

describe("loadAvailabilitySnapshotV2 fail-closed parsing", () => {
  it("fails closed on malformed V2 rows and emits snapshot warnings", async () => {
    const state = baseDb({
      weeklySchedules: [
        { id: "ws-1", venueId: "v1", name: "Regular", isDefault: true, archivedAt: null },
      ],
      weeklyScheduleServices: [
        {
          id: "wss-0",
          venueId: "v1",
          weeklyScheduleId: "ws-1",
          venueServiceId: "vs-dinner",
          weekday: 0,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online"],
          rules: {},
        },
      ],
      dateExceptions: [
        {
          id: "de-bad",
          venueId: "v1",
          kind: "different_hours",
          startsOn: d("2026-11-10"),
          endsOn: d("2026-11-10"),
          scheduleId: null,
          services: { version: 999, bogus: true },
          pacingCap: null,
          bookingOpensAt: null,
          source: "manual",
          holidayKey: null,
          guestMessage: "Broken hours",
          staffNote: null,
          expiresAt: null,
          createdBy: "test",
          createdAt: NOW,
          deletedAt: null,
        },
      ],
      availabilityBlocks: [
        {
          id: "blk-bad",
          venueId: "v1",
          targetKind: "service",
          venueServiceId: null, // invalid: service target requires venueServiceId
          channels: [],
          sectionId: null,
          startsOn: d("2026-11-12"),
          endsOn: d("2026-11-12"),
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
          guestMessage: "Broken block",
          staffNote: null,
          expiresAt: null,
          createdBy: "test",
          createdAt: NOW,
          deletedAt: null,
        },
      ],
    });
    const { prisma } = createFakePrisma(state);
    const logger = { warn: vi.fn() };

    const loaded = await loadAvailabilitySnapshotV2("v1", "2026-11-08", "2026-11-14", NOW, {
      db: prisma,
      logger,
    });
    expect(loaded.warnings).toHaveLength(2);
    expect(loaded.snapshot.config.dateExceptions).toEqual([
      expect.objectContaining({ id: "de-bad", kind: "closed" }),
    ]);
    expect(loaded.snapshot.config.availabilityBlocks).toEqual([
      expect.objectContaining({ id: "blk-bad", targetKind: "venue", window: null }),
    ]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe("loadAvailabilitySnapshot shadow-read (AVAILABILITY_CONFIG_V2_SHADOW)", () => {
  it("does not query V2 tables when AVAILABILITY_CONFIG_V2_SHADOW is unset/false", async () => {
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    const state = baseDb();
    const { prisma, v2Calls } = createFakePrisma(state);
    const logger = { warn: vi.fn() };

    await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
      db: prisma,
      logger,
    });

    expect(v2Calls).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs zero events when shadow-read is enabled and V1 & V2 agree", async () => {
    const state = baseDb();
    const { prisma, v2Calls } = createFakePrisma(state);
    await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    v2Calls.length = 0;

    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    process.env.AVAILABILITY_CONFIG_V2_SHADOW = "true";
    const logger = { warn: vi.fn() };

    const loaded = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
      db: prisma,
      logger,
    });

    expect(loaded.source).toBe("rows");
    expect(v2Calls.length).toBeGreaterThan(0);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs structured availability_v2_shadow_mismatch and never throws when V1 & V2 disagree", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);
    await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    // Introduce V2 drift on 2026-11-06
    state.dateExceptions.push({
      id: "de-drift",
      venueId: "v1",
      kind: "closed",
      startsOn: d("2026-11-06"),
      endsOn: d("2026-11-06"),
      scheduleId: null,
      services: null,
      pacingCap: null,
      bookingOpensAt: null,
      source: "manual",
      holidayKey: null,
      guestMessage: "Drift",
      staffNote: null,
      expiresAt: null,
      createdBy: "test",
      createdAt: NOW,
      deletedAt: null,
    });

    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    process.env.AVAILABILITY_CONFIG_V2_SHADOW = "true";
    const logger = { warn: vi.fn() };

    const loaded = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
      db: prisma,
      logger,
    });

    expect(loaded.source).toBe("rows");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: "v1",
        mismatchCount: expect.any(Number),
        mismatches: expect.arrayContaining([
          expect.objectContaining({ serviceDate: "2026-11-06" }),
        ]),
      }),
      "availability_v2_shadow_mismatch"
    );
  });

  it("swallows V2 read errors during shadow-read, logs availability_v2_shadow_error, and returns the V1 snapshot", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);
    vi.spyOn(prisma.weeklySchedule, "findMany").mockRejectedValueOnce(new Error("v2 transient"));

    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    process.env.AVAILABILITY_CONFIG_V2_SHADOW = "true";
    const logger = { warn: vi.fn() };

    const loaded = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
      db: prisma,
      logger,
    });

    expect(loaded.source).toBe("rows");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "v1", message: "v2 transient" }),
      "availability_v2_shadow_error"
    );
  });

  it("tallies config_v2 / snapshot_v2 comparisons and mismatches for durable rollups", async () => {
    resetShadowTallies();
    const persisted: ShadowRollupDelta[] = [];
    setShadowRollupPersister(async (delta) => {
      persisted.push(delta);
    });
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const state = baseDb();
      const { prisma } = createFakePrisma(state);
      await foldVenue(prisma, "v1", {
        apply: true,
        now: NOW,
        pipelineSampleMode: "interesting-dates",
      });

      process.env.AVAILABILITY_CONFIG_V2_READ = "false";
      process.env.AVAILABILITY_CONFIG_V2_SHADOW = "true";
      const logger = { warn: vi.fn() };

      // 1) Matching read -> compared: 1, mismatched: 0
      await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
        db: prisma,
        logger,
      });

      // 2) V2 read error -> compared: +1, mismatched: +1
      vi.spyOn(prisma.weeklySchedule, "findMany").mockRejectedValueOnce(new Error("v2 boom"));
      await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-07", NOW, {
        db: prisma,
        logger,
      });

      await flushShadowTallies();
      expect(persisted).toEqual([
        expect.objectContaining({
          pipeline: "config_v2",
          caller: "snapshot_v2",
          compared: 2,
          mismatched: 1,
        }),
      ]);
    } finally {
      infoSpy.mockRestore();
      resetShadowTallies();
      setShadowRollupPersister(null);
    }
  });
});

describe("dual-write (AVAILABILITY_CONFIG_V2_DUAL_WRITE)", () => {
  const caller = { isManager: true, actorId: "mgr-1", actorName: "Manager" };

  it("is a strict no-op when flag is disabled", async () => {
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    const state = baseDb();
    const { tx, v2Calls } = createFakePrisma(state);

    const saved = await commitSave(
      tx as never,
      { venueId: "v1", actorId: "mgr-1", version: { expected: 3 }, now: NOW },
      async (cfgState) => ({
        next: {
          ...cfgState.effective,
          dateRules: [
            ...cfgState.effective.dateRules,
            {
              id: "dr-noop",
              kind: "closure",
              targetKind: "venue",
              startsOn: "2026-11-25",
              endsOn: "2026-11-25",
            },
          ],
        },
        kind: "config",
      })
    );

    expect(saved.kind).toBe("saved");
    expect(v2Calls).toEqual([]);
    expect(state.weeklySchedules).toHaveLength(0);
    expect(state.dateExceptions).toHaveLength(0);
  });

  it("mirrors commitSave, createClosure, reopenClosure, setTonight, endTonight and materialiseSectionClosures to V2 when enabled", async () => {
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    process.env.AVAILABILITY_CONFIG_V2_DUAL_WRITE = "true";
    const state = baseDb({ reservations: [] });
    const { prisma, tx } = createFakePrisma(state);

    // 1. createClosure (whole-day venue closure -> DateException)
    const closed = await createClosure(
      {
        venueId: "v1",
        caller,
        body: {
          expectedVersion: 3,
          rule: {
            id: "cl-1",
            kind: "closure",
            targetKind: "venue",
            startsOn: "2026-11-25",
            endsOn: "2026-11-25",
            guestMessage: "Closed!",
          } as DateRule,
          decisions: [],
        },
        idempotencyKey: "k-cl-1",
        now: NOW,
      },
      prisma
    );
    expect(closed.kind).toBe("saved");
    expect(state.weeklySchedules).toHaveLength(1);
    expect(state.dateExceptions).toContainEqual(
      expect.objectContaining({ id: "cl-1", kind: "closed", guestMessage: "Closed!" })
    );

    // 2. setTonight (pause_online -> AvailabilityBlock channel) + pacing -> DateException pacingCap
    const tonightRes = await setTonight(
      {
        venueId: "v1",
        caller,
        body: {
          expectedVersion: 4,
          ruleId: "ton-pause-1",
          change: { type: "pause_online" },
          decisions: [],
        },
        now: NOW,
      },
      prisma
    );
    expect(tonightRes.kind).toBe("saved");
    expect(state.availabilityBlocks).toContainEqual(
      expect.objectContaining({
        id: "ton-pause-1",
        targetKind: "channel",
        channels: ["online"],
        source: "tonight",
      })
    );

    const tonightPacing = await setTonight(
      {
        venueId: "v1",
        caller,
        body: {
          expectedVersion: 5,
          ruleId: "ton-pace-1",
          change: { type: "pacing", covers: 12 },
          decisions: [],
        },
        now: NOW,
      },
      prisma
    );
    expect(tonightPacing.kind).toBe("saved");
    expect(state.dateExceptions).toContainEqual(
      expect.objectContaining({
        id: "ton-pace-1",
        kind: "different_hours",
        pacingCap: 12,
        source: "tonight",
      })
    );

    // 3. endTonight -> removes Tonight block from V2
    const ended = await endTonight(
      { venueId: "v1", ruleId: "ton-pause-1", caller, now: NOW },
      prisma
    );
    expect(ended.kind).toBe("ended");
    expect(state.availabilityBlocks.filter((b) => b["deletedAt"] == null)).toHaveLength(0);

    // 4. Add a section closure then materialiseSectionClosures -> V2 block becomes targetKind="table" with join rows
    const secClosed = await createClosure(
      {
        venueId: "v1",
        caller,
        body: {
          expectedVersion: 7,
          rule: {
            id: "cl-sec",
            kind: "closure",
            targetKind: "tables",
            sectionId: "sec-patio",
            startsOn: "2026-11-26",
            endsOn: "2026-11-28",
          } as DateRule,
          decisions: [],
        },
        idempotencyKey: "k-cl-sec",
        now: NOW,
      },
      prisma
    );
    expect(secClosed.kind).toBe("saved");
    expect(state.availabilityBlocks).toContainEqual(
      expect.objectContaining({ id: "cl-sec", targetKind: "section", sectionId: "sec-patio" })
    );

    const matCount = await materialiseSectionBlocks(tx as never, {
      venueId: "v1",
      sectionIds: ["sec-patio"],
      now: NOW,
      actor: { actorId: "mgr-1" },
    });
    expect(matCount).toBe(1);
    expect(state.availabilityBlocks).toContainEqual(
      expect.objectContaining({ id: "cl-sec", targetKind: "table", sectionId: null })
    );
    expect(state.availabilityBlockTables).toContainEqual(
      expect.objectContaining({ blockId: "cl-sec", tableId: "t1" })
    );

    // 5. reopenClosure -> removes closure from V2
    const reopened = await reopenClosure(
      {
        venueId: "v1",
        ruleId: "cl-1",
        caller,
        tellCancelledGuests: false,
        now: NOW,
      },
      prisma
    );
    expect(reopened.kind).toBe("reopened");
    expect(
      state.dateExceptions.filter((e) => e["id"] === "cl-1" && e["deletedAt"] == null)
    ).toEqual([]);

    // Verify full snapshot parity between V1 and V2 after all mutations!
    const v1Loaded = await loadAvailabilitySnapshot("v1", "2026-11-01", "2026-12-01", NOW, {
      db: prisma,
    });
    const v2Loaded = await loadAvailabilitySnapshotV2("v1", "2026-11-01", "2026-12-01", NOW, {
      db: prisma,
    });
    expect(() =>
      assertResolvedDayEquality(
        v1Loaded.snapshot,
        v2Loaded.snapshot,
        "2026-11-01",
        "2026-12-01",
        NOW
      )
    ).not.toThrow();
  });
});

describe("reverse projection & emergency rollback (projectV2ToV1 / rollbackVenueToV1)", () => {
  it("projects V2 weekly schedules, nested exceptions, and repeating blocks with excludedDates back to V1 with 368-day equality", () => {
    const v2: AvailabilityConfigV2 = {
      venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0, archivedAt: null }],
      weeklySchedules: [
        { id: "ws-def", name: "Regular", isDefault: true, archivedAt: null },
        { id: "ws-sum", name: "Summer", isDefault: false, archivedAt: null },
      ],
      weeklyScheduleServices: [
        ...[0, 1, 2, 3, 4, 5, 6].map((wd) => ({
          id: `wss-def-${wd}`,
          weeklyScheduleId: "ws-def",
          venueServiceId: "vs-dinner",
          weekday: wd,
          opensAt: wd === 5 || wd === 6 ? 960 : 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1 as const, interval: 30 },
          bookingTypes: ["online" as const, "phone" as const],
          rules: { version: 1 as const, bufferMinutes: 15 },
        })),
        ...[0, 1, 2, 3, 4, 5, 6].map((wd) => ({
          id: `wss-sum-${wd}`,
          weeklyScheduleId: "ws-sum",
          venueServiceId: "vs-dinner",
          weekday: wd,
          opensAt: 960,
          lastSeatingAt: 1320,
          closesAt: 1380,
          seating: { version: 1 as const, interval: 30 },
          bookingTypes: ["online" as const, "phone" as const],
        })),
      ],
      dateExceptions: [
        {
          id: "de-summer",
          kind: "use_schedule",
          startsOn: "2027-06-01",
          endsOn: "2027-08-31",
          scheduleId: "ws-sum",
          source: "manual",
        },
        {
          id: "de-jul4-range",
          kind: "closed",
          startsOn: "2027-07-04",
          endsOn: "2027-07-06",
          source: "holiday",
          guestMessage: "Holiday break",
        },
        {
          id: "de-jul5-open",
          kind: "different_hours",
          startsOn: "2027-07-05",
          endsOn: "2027-07-05",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 1080,
                lastSeatingAt: 1200,
                closesAt: 1260,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online"],
              },
            ],
          },
          source: "manual",
          guestMessage: "Special Jul 5",
        },
      ],
      availabilityBlocks: [
        {
          id: "blk-repeat-chan",
          targetKind: "channel",
          channels: ["online"],
          startsOn: "2026-11-01",
          endsOn: "2026-12-31",
          repeatWeekdays: [1],
          excludedDates: ["2026-11-09"],
          window: null,
          source: "pause",
          guestMessage: "Mondays paused",
        },
      ],
      availabilityBlockTables: [],
    };

    const v1 = projectV2ToV1(v2);
    expect(() =>
      assertResolvedDayEquality(
        { timezone: "UTC", config: v1 },
        { timezone: "UTC", config: v2 },
        "2026-10-31",
        "2027-11-02",
        NOW,
        { pipelineSampleMode: "interesting-dates" }
      )
    ).not.toThrow();
  });

  it("rollbackVenueToV1 supports dry-run and apply with in-transaction verification", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);
    await foldVenue(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });

    // Mutate V2 directly (simulating a Stage 4 V2-only write)
    state.dateExceptions.push({
      id: "de-v2-only",
      venueId: "v1",
      kind: "closed",
      startsOn: d("2026-11-28"),
      endsOn: d("2026-11-28"),
      scheduleId: null,
      services: null,
      pacingCap: null,
      bookingOpensAt: null,
      source: "manual",
      holidayKey: null,
      guestMessage: "V2 closure",
      staffNote: null,
      expiresAt: null,
      createdBy: "mgr-1",
      createdAt: NOW,
      deletedAt: null,
    });

    const dry = await rollbackVenueToV1(prisma, "v1", {
      apply: false,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(dry.outcome).toBe("would_rollback");
    expect(state.dateRules.some((r) => r["id"] === "de-v2-only")).toBe(false);

    const applied = await rollbackVenueToV1(prisma, "v1", {
      apply: true,
      now: NOW,
      pipelineSampleMode: "interesting-dates",
    });
    expect(applied.outcome).toBe("rolled_back");
    expect(state.dateRules.some((r) => r["id"] === "de-v2-only" && r["deletedAt"] == null)).toBe(
      true
    );
  });
});

describe("CLI runners (runFoldMigration & runFoldRollback)", () => {
  it("reports counts, mismatches, unreadable venues, and errors cleanly", async () => {
    const state = baseDb();
    const { prisma } = createFakePrisma(state);
    vi.mocked(getAllVenueIds).mockResolvedValueOnce(["v1", "v-missing"]);

    const lines: string[] = [];
    const summary = await runFoldMigration(
      prisma,
      { apply: false, now: NOW, pipelineSampleMode: "interesting-dates" },
      (line) => lines.push(line)
    );
    expect(summary.venues).toBe(2);
    expect(summary.counts).toEqual({ would_migrate: 1, not_found: 1 });
    expect(summary.mismatches).toEqual([]);
    expect(summary.errors).toEqual([]);
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as FoldVenueOutcome;
    expect(first.outcome).toBe("would_migrate");

    // Rollback runner when venue has no V2 config yet
    vi.mocked(getAllVenueIds).mockResolvedValueOnce(["v1"]);
    const rbLines: string[] = [];
    const rbSummary = await runFoldRollback(
      prisma,
      { apply: false, now: NOW, pipelineSampleMode: "interesting-dates" },
      (line) => rbLines.push(line)
    );
    expect(rbSummary.counts).toEqual({ no_v2_config: 1 });
    expect(rbSummary.mismatches).toEqual([]);
    expect(rbSummary.errors).toEqual([]);
  });
});
