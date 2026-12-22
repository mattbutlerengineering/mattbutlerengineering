import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { AVAILABILITY_CONFIG_PREFIX } from "@mbe/types";
import { buildApp } from "../app.js";
import { storeClientOf } from "../test/store-client.js";
import { saveAvailabilityConfig } from "./availability-commit.js";
import { getAvailabilityConfig } from "./availability-config.js";
import { saveAvailabilityConfigV2 } from "./availability-config-v2.js";
import { createClosureV2 } from "./closure-command-v2.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

const NOW = new Date("2026-10-25T19:00:00.000Z");
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

interface V2World {
  version: number;
  dateExceptions: Record<string, unknown>[];
  availabilityBlocks: Record<string, unknown>[];
  blockTables: Array<{ blockId: string; tableId: string; venueId: string }>;
  outcomes: Record<string, unknown>[];
  changes: Record<string, unknown>[];
  reservations: Array<{
    id: string;
    tableId: string | null;
    date: Date;
    startTime: Date;
    endTime: Date;
    partySize: number;
    status: string;
    guestName: string | null;
    originHost?: string | null;
    locale?: string | null;
    deposit?: null;
  }>;
}

function createV2World(over: Partial<V2World> = {}): V2World {
  return {
    version: 4,
    dateExceptions: [],
    availabilityBlocks: [],
    blockTables: [],
    outcomes: [],
    changes: [],
    reservations: [],
    ...over,
  };
}

function v2Client(w: V2World) {
  const tx = {
    venue: {
      findUnique: vi.fn(async () => ({
        ianaTimezone: "UTC",
        settings: {},
        operatingHours: null,
        availabilityVersion: w.version,
        hostEmergencyClose: false,
      })),
      updateMany: vi.fn(async ({ where }: { where: { availabilityVersion: number } }) => {
        if (where.availabilityVersion !== w.version) return { count: 0 };
        w.version += 1;
        return { count: 1 };
      }),
      update: vi.fn(async () => ({ availabilityVersion: w.version })),
    },
    venueService: {
      findMany: vi.fn(async () => [
        { id: "vs-dinner", venueId: "v1", name: "Dinner", position: 0, archivedAt: null },
      ]),
      create: vi.fn(),
      update: vi.fn(),
    },
    weeklySchedule: {
      findMany: vi.fn(async () => [
        { id: "ws-default", venueId: "v1", name: "Regular", isDefault: true, archivedAt: null },
      ]),
      create: vi.fn(),
      update: vi.fn(),
    },
    weeklyScheduleService: {
      findMany: vi.fn(async () =>
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          id: `wss-${weekday}`,
          venueId: "v1",
          weeklyScheduleId: "ws-default",
          venueServiceId: "vs-dinner",
          weekday,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
          rules: {},
        }))
      ),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    dateException: {
      findMany: vi.fn(async () => w.dateExceptions.filter((e) => e["deletedAt"] == null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        w.dateExceptions.push({ deletedAt: null, ...data });
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          w.dateExceptions = w.dateExceptions.map((e) =>
            e["id"] === where.id ? { ...e, ...data } : e
          );
        }
      ),
      updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        w.dateExceptions = w.dateExceptions.map((e) =>
          where.id.in.includes(e["id"] as string) ? { ...e, deletedAt: NOW } : e
        );
        return { count: where.id.in.length };
      }),
    },
    availabilityBlock: {
      findMany: vi.fn(async () =>
        w.availabilityBlocks
          .filter((b) => b["deletedAt"] == null)
          .map((b) => ({
            ...b,
            tables: w.blockTables
              .filter((jt) => jt.blockId === b["id"])
              .map((jt) => ({ tableId: jt.tableId })),
          }))
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        w.availabilityBlocks.push({ deletedAt: null, ...data });
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          w.availabilityBlocks = w.availabilityBlocks.map((b) =>
            b["id"] === where.id ? { ...b, ...data } : b
          );
        }
      ),
      updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        w.availabilityBlocks = w.availabilityBlocks.map((b) =>
          where.id.in.includes(b["id"] as string) ? { ...b, deletedAt: NOW } : b
        );
        return { count: where.id.in.length };
      }),
    },
    availabilityBlockTable: {
      createMany: vi.fn(
        async ({
          data,
        }: {
          data: Array<{ blockId: string; tableId: string; venueId: string }>;
        }) => {
          w.blockTables.push(...data);
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: { blockId: string } }) => {
        w.blockTables = w.blockTables.filter((jt) => jt.blockId !== where.blockId);
      }),
    },
    table: {
      findMany: vi.fn(async () => [
        {
          id: "t-1",
          name: "T1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          priority: 1,
        },
        {
          id: "t-2",
          name: "T2",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          priority: 1,
        },
      ]),
    },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    reservation: {
      findMany: vi.fn(async () => w.reservations.filter((r) => r.status !== "CANCELLED")),
      updateMany: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const found = w.reservations.find((r) => r.id === where.id);
          if (!found) return { count: 0 };
          Object.assign(found, data);
          return { count: 1 };
        }
      ),
    },
    reservationHold: { findMany: vi.fn(async () => []) },
    reservationEvent: { createMany: vi.fn(async () => ({})) },
    reservationTimeUpgradeAuthorization: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    closureOutcome: {
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => []),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        w.outcomes.push(...data);
      }),
    },
    availabilityChange: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        w.changes.push(data);
        return { id: `chg-${w.changes.length}` };
      }),
    },
    $executeRaw: vi.fn(async () => 1),
  };
  return { client: storeClientOf(tx), tx };
}

describe("ADR-041 Stage 4 V2 conflict validation & ClosureOutcome linking", () => {
  afterEach(() => {
    delete process.env.AVAILABILITY_CONFIG_V2_READ;
  });

  it("refuses crossing DateExceptions with exception_conflict naming both records", async () => {
    const w = createV2World({
      dateExceptions: [
        {
          id: "exc-existing",
          kind: "closed",
          startsOn: d("2026-12-20"),
          endsOn: d("2026-12-25"),
          scheduleId: null,
          services: null,
          pacingCap: null,
          bookingOpensAt: null,
          source: "manual",
          holidayKey: null,
          guestMessage: null,
          staffNote: null,
          expiresAt: null,
          deletedAt: null,
        },
      ],
    });
    const { client } = v2Client(w);

    const outcome = await saveAvailabilityConfigV2(
      {
        venueId: "v1",
        actorId: "mgr-1",
        body: {
          expectedVersion: 4,
          changes: {
            upsert: {
              dateExceptions: [
                {
                  id: "exc-incoming",
                  kind: "closed",
                  startsOn: d("2026-12-23").toISOString().slice(0, 10),
                  endsOn: d("2026-12-28").toISOString().slice(0, 10),
                  source: "manual",
                },
              ],
            },
            remove: {},
          },
        },
        now: NOW,
      },
      client
    );

    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") throw new Error("expected invalid");
    const conflict = outcome.issues.find((i) => i.code === "exception_conflict");
    expect(conflict).toBeDefined();
    expect(conflict).toMatchObject({
      code: "exception_conflict",
      exceptionIds: ["exc-existing", "exc-incoming"],
      firstConflictDate: "2026-12-23",
    });
  });

  it("refuses overlapping same-target AvailabilityBlocks with block_conflict naming both records", async () => {
    const w = createV2World({
      availabilityBlocks: [
        {
          id: "blk-existing",
          targetKind: "table",
          venueServiceId: null,
          channels: [],
          sectionId: null,
          startsOn: d("2026-12-20"),
          endsOn: d("2026-12-22"),
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 1080, to: 1200 },
          source: "manual",
          guestMessage: null,
          staffNote: null,
          expiresAt: null,
          deletedAt: null,
        },
      ],
      blockTables: [{ blockId: "blk-existing", tableId: "t-1", venueId: "v1" }],
    });
    const { client } = v2Client(w);

    const outcome = await saveAvailabilityConfigV2(
      {
        venueId: "v1",
        actorId: "mgr-1",
        body: {
          expectedVersion: 4,
          changes: {
            upsert: {
              availabilityBlocks: [
                {
                  id: "blk-incoming",
                  targetKind: "table",
                  tableIds: ["t-1"],
                  startsOn: "2026-12-21",
                  endsOn: "2026-12-23",
                  repeatWeekdays: [],
                  excludedDates: [],
                  window: { version: 1, from: 1140, to: 1260 },
                  source: "manual",
                },
              ],
            },
            remove: {},
          },
        },
        now: NOW,
      },
      client
    );

    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") throw new Error("expected invalid");
    const conflict = outcome.issues.find((i) => i.code === "block_conflict");
    expect(conflict).toBeDefined();
    expect(conflict).toMatchObject({
      code: "block_conflict",
      blockIds: ["blk-existing", "blk-incoming"],
      firstConflictDate: "2026-12-21",
      overlapWindow: { from: 1140, to: 1200 },
    });
  });

  it("returns 422 invalid-config with both conflicting record IDs over HTTP on PUT /v2/config", async () => {
    const saveV2 = vi.fn(async () => ({
      kind: "invalid" as const,
      issues: [
        {
          path: "dateExceptions[1]",
          code: "exception_conflict",
          message: "Overlaps existing exception exc-a on 2026-12-24",
          conflictWithId: "exc-a",
          exceptionIds: ["exc-a", "exc-b"] as [string, string],
          firstConflictDate: "2026-12-24",
        },
      ],
    }));

    const prevEnv = {
      AUTH_BYPASS_IN_TESTS: process.env.AUTH_BYPASS_IN_TESTS,
      AUTH_AUTHORITY: process.env.AUTH_AUTHORITY,
      AUTH_AUDIENCE: process.env.AUTH_AUDIENCE,
    };
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    const app: FastifyInstance = await buildApp({
      logger: false,
      services: {
        availabilityConfigService: {
          get: vi.fn(),
          getV2: vi.fn(),
          save: vi.fn(),
          saveV2,
          preview: vi.fn(),
          previewV2: vi.fn(),
          listDays: vi.fn(),
          check: vi.fn(),
          traceDay: vi.fn(),
          walkRequest: vi.fn(),
        } as never,
      },
    });
    await app.ready();
    try {
      const res = await app.inject({
        method: "PUT",
        url: `${AVAILABILITY_CONFIG_PREFIX}/v1/availability/v2/config`,
        headers: { "x-auth-bypass": "true" },
        payload: {
          expectedVersion: 4,
          changes: {
            upsert: {
              dateExceptions: [
                {
                  id: "exc-b",
                  kind: "closed",
                  startsOn: "2026-12-24",
                  endsOn: "2026-12-24",
                  source: "manual",
                },
              ],
            },
            remove: {},
          },
        },
      });
      expect(res.statusCode).toBe(422);
      const body = res.json();
      expect(body.code).toBe("invalid-config");
      expect(body.issues[0]).toMatchObject({
        code: "exception_conflict",
        conflictWithId: "exc-a",
        exceptionIds: ["exc-a", "exc-b"],
        firstConflictDate: "2026-12-24",
      });
    } finally {
      await app.close();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("links ClosureOutcome rows via dateExceptionId (not dateRuleId) on V2 DateException closure", async () => {
    const w = createV2World({
      reservations: [
        {
          id: "res-1",
          tableId: "t-1",
          date: d("2026-12-25"),
          startTime: new Date("2026-12-25T18:00:00.000Z"),
          endTime: new Date("2026-12-25T19:30:00.000Z"),
          partySize: 2,
          status: "CONFIRMED",
          guestName: "Ada",
          deposit: null,
        },
      ],
    });
    const { client } = v2Client(w);

    const outcome = await createClosureV2(
      {
        venueId: "v1",
        caller: { isManager: true, actorId: "mgr-1", actorName: "Manager" },
        body: {
          expectedVersion: 4,
          target: {
            kind: "exception",
            exception: {
              id: "exc-xmas",
              kind: "closed",
              startsOn: "2026-12-25",
              endsOn: "2026-12-25",
              source: "manual",
              guestMessage: "Merry Christmas!",
            },
          },
          decisions: [{ groupKey: "2026-12-25:closed", action: "cancel" }],
        },
        idempotencyKey: "k-xmas",
        now: NOW,
      },
      client
    );

    expect(outcome.kind).toBe("saved");
    expect(w.outcomes).toHaveLength(1);
    expect(w.outcomes[0]).toMatchObject({
      dateRuleId: null,
      dateExceptionId: "exc-xmas",
      availabilityBlockId: null,
      reservationId: "res-1",
      action: "cancel",
    });
    expect(w.changes[0]).toMatchObject({
      inverse: expect.objectContaining({ version: 2 }),
    });
  });

  it("loadAvailabilitySnapshot defaults to V2 tables and supports AVAILABILITY_CONFIG_V2_READ=false rollback", async () => {
    const w = createV2World();
    const { tx } = v2Client(w);
    const v1ScheduleFind = vi.fn(async () => [
      {
        id: "sch-1",
        venueId: "v1",
        name: "V1",
        kind: "regular",
        isRegular: true,
        archivedAt: null,
      },
    ]);
    const db = {
      ...tx,
      schedule: { findMany: v1ScheduleFind },
      scheduleService: { findMany: vi.fn(async () => []) },
      scheduleAssignment: { findMany: vi.fn(async () => []) },
      dateRule: { findMany: vi.fn(async () => []) },
    };

    // Default (AVAILABILITY_CONFIG_V2_READ unset -> true): reads V2, never queries V1 schedule table.
    const v2Loaded = await loadAvailabilitySnapshot("v1", "2026-11-01", "2026-11-02", NOW, {
      db: db as never,
    });
    expect(v2Loaded.snapshotV2).toBeDefined();
    expect(v2Loaded.source).toBe("rows");
    expect(v1ScheduleFind).not.toHaveBeenCalled();

    // Emergency rollback: AVAILABILITY_CONFIG_V2_READ=false reads V1 tables and leaves snapshotV2 unset.
    process.env.AVAILABILITY_CONFIG_V2_READ = "false";
    const v1Loaded = await loadAvailabilitySnapshot("v1", "2026-11-01", "2026-11-02", NOW, {
      db: db as never,
    });
    expect(v1Loaded.snapshotV2).toBeUndefined();
    expect(v1ScheduleFind).toHaveBeenCalledTimes(1);
  });

  it("V1 save -> V1 rename on V2 store preserves weeklyScheduleServices IDs and uses UUIDs for new rows", async () => {
    const w = createV2World();
    const createdWssIds: string[] = [];
    const { tx } = v2Client(w);
    let storedSchedules = [
      { id: "ws-1", venueId: "v1", name: "Regular", isDefault: true, archivedAt: null },
    ];
    let storedWss = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `existing-wss-${weekday}`,
      venueId: "v1",
      weeklyScheduleId: "ws-1",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
      rules: {},
    }));
    const fullTx = {
      ...tx,
      dateRule: { findMany: vi.fn(async () => []) },
      weeklySchedule: {
        ...tx.weeklySchedule,
        findMany: vi.fn(async () => storedSchedules),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            storedSchedules = storedSchedules.map((s) =>
              s.id === where.id ? { ...s, ...data } : s
            );
          }
        ),
        create: vi.fn(async ({ data }: { data: (typeof storedSchedules)[number] }) => {
          storedSchedules = [...storedSchedules, data];
        }),
      },
      weeklyScheduleService: {
        ...tx.weeklyScheduleService,
        findMany: vi.fn(async () => storedWss),
        create: vi.fn(async ({ data }: { data: (typeof storedWss)[number] }) => {
          createdWssIds.push(data.id);
          storedWss = [...storedWss, data];
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            storedWss = storedWss.map((r) => (r.id === where.id ? { ...r, ...data } : r));
          }
        ),
        deleteMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          storedWss = storedWss.filter((r) => !where.id.in.includes(r.id));
        }),
      },
    };
    const client = storeClientOf(fullTx);

    // 1) Rename the regular schedule via V1 API -> updates in place, preserves all existing wss IDs.
    const state1 = (await getAvailabilityConfig("v1", NOW, client))!;
    const reg = state1.config.schedules.find((s) => s.isRegular)!;
    const first = await saveAvailabilityConfig(
      {
        venueId: "v1",
        actorId: "mgr-1",
        body: {
          expectedVersion: 4,
          changes: { upsert: { schedules: [{ ...reg, name: "Renamed A" }] }, remove: {} },
          scopeConflicts: "keep",
        },
        now: NOW,
      },
      client
    );
    expect(first).toMatchObject({ kind: "saved", version: 5 });
    expect(createdWssIds).toEqual([]);
    expect(storedWss.map((r) => r.id)).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((i) => `existing-wss-${i}`)
    );

    // 2) Second V1 save adding an alternate schedule -> creates new wss rows with UUID IDs (never wss_1).
    const second = await saveAvailabilityConfig(
      {
        venueId: "v1",
        actorId: "mgr-2",
        body: {
          expectedVersion: 5,
          changes: {
            upsert: {
              schedules: [
                {
                  id: "ws-alt",
                  name: "Summer",
                  kind: "alternate",
                  isRegular: false,
                  archivedAt: null,
                },
              ],
              scheduleServices: [
                {
                  id: "ss-alt",
                  scheduleId: "ws-alt",
                  venueServiceId: "vs-dinner",
                  opensAt: 960,
                  lastSeatingAt: 1200,
                  closesAt: 1320,
                  seating: { version: 1, interval: 15 },
                  bookingTypes: ["online", "phone"],
                  weekdays: [5, 6],
                  dayHours: { version: 1, sets: [] },
                },
              ],
              assignments: [
                {
                  id: "as-alt",
                  scheduleId: "ws-alt",
                  weekdays: [0, 1, 2, 3, 4, 5, 6],
                  startsOn: "2027-06-01",
                  endsOn: "2027-08-31",
                  precedence: 10,
                },
              ],
            },
            remove: {},
          },
          scopeConflicts: "keep",
        },
        now: NOW,
      },
      client
    );
    expect(second).toMatchObject({ kind: "saved", version: 6 });
    expect(createdWssIds.length).toBeGreaterThan(0);
    expect(createdWssIds.every((id) => /^wss_[0-9a-f-]{36}$/.test(id))).toBe(true);
  });

  it("refuses partyRange.max exceeding Venue.settings.maxPartySize on save (#12842)", async () => {
    const w = createV2World();
    const { client, tx } = v2Client(w);
    tx.venue.findUnique.mockResolvedValue({
      ianaTimezone: "UTC",
      settings: { maxPartySize: 6 },
      operatingHours: null,
      availabilityVersion: w.version,
      hostEmergencyClose: false,
    });

    const outcome = await saveAvailabilityConfigV2(
      {
        venueId: "v1",
        actorId: "mgr-1",
        body: {
          expectedVersion: 4,
          changes: {
            upsert: {
              weeklyScheduleServices: [
                {
                  id: "wss-1",
                  weeklyScheduleId: "ws-default",
                  venueServiceId: "vs-dinner",
                  weekday: 1,
                  opensAt: 1020,
                  lastSeatingAt: 1260,
                  closesAt: 1380,
                  seating: { version: 1, interval: 15 },
                  bookingTypes: ["online", "phone"],
                  rules: { version: 1, partyRange: { min: 2, max: 8 } },
                },
              ],
            },
            remove: {},
          },
        },
        now: NOW,
      },
      client
    );

    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") throw new Error("expected invalid");
    expect(outcome.issues).toEqual([
      expect.objectContaining({
        code: "party_range_exceeds_venue_max",
        path: expect.stringContaining("rules.partyRange.max"),
      }),
    ]);
  });

  it("round-trips partyRange and durationRules on weeklyScheduleServices and dateExceptions (#12842)", async () => {
    const w = createV2World();
    const { client, tx } = v2Client(w);
    tx.venue.findUnique.mockResolvedValue({
      ianaTimezone: "UTC",
      settings: { maxPartySize: 8 },
      operatingHours: null,
      availabilityVersion: w.version,
      hostEmergencyClose: false,
    });
    const savedRules = {
      version: 1 as const,
      partyRange: { min: 2, max: 6 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 105 }],
    };

    const outcome = await saveAvailabilityConfigV2(
      {
        venueId: "v1",
        actorId: "mgr-1",
        body: {
          expectedVersion: 4,
          changes: {
            upsert: {
              weeklyScheduleServices: [
                {
                  id: "wss-1",
                  weeklyScheduleId: "ws-default",
                  venueServiceId: "vs-dinner",
                  weekday: 1,
                  opensAt: 1020,
                  lastSeatingAt: 1260,
                  closesAt: 1380,
                  seating: { version: 1, interval: 15 },
                  bookingTypes: ["online", "phone"],
                  rules: savedRules,
                },
              ],
              dateExceptions: [
                {
                  id: "ex-special",
                  kind: "different_hours",
                  startsOn: "2027-02-14",
                  endsOn: "2027-02-14",
                  services: {
                    version: 1,
                    services: [
                      {
                        venueServiceId: "vs-dinner",
                        opensAt: 1020,
                        lastSeatingAt: 1260,
                        closesAt: 1380,
                        seating: { version: 1, interval: 15 },
                        bookingTypes: ["online", "phone"],
                        rules: savedRules,
                      },
                    ],
                  },
                  source: "manual",
                },
              ],
            },
            remove: {},
          },
        },
        now: NOW,
      },
      client
    );

    expect(outcome).toMatchObject({ kind: "saved", version: 5 });
    expect(tx.weeklyScheduleService.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "wss-1" },
        data: expect.objectContaining({ rules: savedRules }),
      })
    );
    expect(w.dateExceptions[0]).toMatchObject({
      id: "ex-special",
      services: {
        version: 1,
        services: [expect.objectContaining({ rules: savedRules })],
      },
    });
  });
});
