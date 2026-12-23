import { vi } from "vitest";
import { Prisma } from "../generated/prisma/index.js";
import { fakeStoreClient } from "./store-client.js";

const normalizeNull = (value: unknown) =>
  value === Prisma.DbNull || value === Prisma.JsonNull ? null : value;

/** An in-memory V2 venue (one default dinner schedule, two tables) behind the availability store fake. */
export interface Store {
  version: number;
  dateExceptions: Record<string, unknown>[];
  availabilityBlocks: Record<string, unknown>[];
  changes: Record<string, unknown>[];
}

export function availabilityStore(store: Store) {
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    store.changes = [...store.changes, data];
    return { id: `chg-${store.changes.length}` };
  });
  const { client, tx } = fakeStoreClient(
    {
      venueService: {
        findMany: vi.fn(async () => [
          { id: "vs-dinner", venueId: "v", name: "Dinner", position: 0, archivedAt: null },
        ]),
      },
      weeklySchedule: {
        findMany: vi.fn(async () => [
          {
            id: "sch-1",
            venueId: "v",
            name: "Regular",
            isDefault: true,
            archivedAt: null,
          },
        ]),
      },
      weeklyScheduleService: {
        findMany: vi.fn(async () =>
          [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            id: `ss-${weekday}`,
            venueId: "v",
            weeklyScheduleId: "sch-1",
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
      },
      dateException: {
        findMany: vi.fn(async () => store.dateExceptions),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          store.dateExceptions = [...store.dateExceptions, { deletedAt: null, ...data }];
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            store.dateExceptions = store.dateExceptions.map((r) =>
              r["id"] === where.id ? { ...r, ...data } : r
            );
          }
        ),
        updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          store.dateExceptions = store.dateExceptions.filter(
            (r) => !where.id.in.includes(r["id"] as string)
          );
          return { count: 1 };
        }),
      },
      availabilityBlock: {
        findMany: vi.fn(async () => store.availabilityBlocks.map((b) => ({ tables: [], ...b }))),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          store.availabilityBlocks = [
            ...store.availabilityBlocks,
            {
              deletedAt: null,
              repeatWeekdays: [],
              excludedDates: [],
              ...data,
              window: normalizeNull(data["window"] ?? null),
            },
          ];
        }),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            store.availabilityBlocks = store.availabilityBlocks.map((r) =>
              r["id"] === where.id
                ? {
                    ...r,
                    ...data,
                    ...("window" in data ? { window: normalizeNull(data["window"]) } : {}),
                  }
                : r
            );
          }
        ),
        updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          store.availabilityBlocks = store.availabilityBlocks.filter(
            (r) => !where.id.in.includes(r["id"] as string)
          );
          return { count: 1 };
        }),
      },
      availabilityBlockTable: {
        createMany: vi.fn(async () => ({})),
        deleteMany: vi.fn(async () => ({})),
      },
      venue: {
        findUnique: vi.fn(async () => ({
          ianaTimezone: "America/Los_Angeles",
          settings: {},
          operatingHours: null,
          availabilityVersion: store.version,
          hostEmergencyClose: false,
        })),
        updateMany: vi.fn(async ({ where }: { where: { availabilityVersion: number } }) => {
          if (where.availabilityVersion !== store.version) return { count: 0 };
          store.version += 1;
          return { count: 1 };
        }),
        update: vi.fn(async ({ data }: { data?: { availabilityVersion?: unknown } } = {}) => {
          if (data?.availabilityVersion) store.version += 1;
          return { availabilityVersion: store.version };
        }),
      },
      floorPlanSection: { findMany: vi.fn(async () => []) },
      reservation: { findMany: vi.fn(async () => []) },
      table: {
        findMany: vi.fn(async () => [
          { id: "t-1", isActive: true },
          { id: "t-2", isActive: true },
        ]),
      },
      availabilityChange: {
        findFirst: vi.fn(async () => store.changes.at(-1) ?? null),
        findMany: vi.fn(async () => []),
        create,
      },
    },
    {}
  );
  return { client, tx, create };
}
