import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: { venue: { findUnique: vi.fn() } } });
});
vi.mock("./availability-config-v2.js", () => ({ loadConfigStateV2: vi.fn() }));

import { loadConfigStateV2 } from "./availability-config-v2.js";
import { pausedTableIds, runningTurnRules } from "./paused-tables.js";

const FRIDAY = "2026-06-05";

/** Dinner runs 17:00 to 02:00 every night, New York time. */
const dinner = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  id: `wss-${weekday}`,
  weeklyScheduleId: "ws",
  venueServiceId: "vs",
  weekday,
  opensAt: 1020,
  lastSeatingAt: 1500,
  closesAt: 1560,
  seating: { version: 1, interval: 30 },
  bookingTypes: ["online", "phone"],
}));

const block = (overrides: object) => ({
  id: "b1",
  targetKind: "table",
  tableIds: ["t1"],
  startsOn: FRIDAY,
  endsOn: FRIDAY,
  repeatWeekdays: [],
  excludedDates: [],
  source: "tonight",
  ...overrides,
});

function venueWith(blocks: object[], services: object[] = dinner): void {
  vi.mocked(loadConfigStateV2).mockResolvedValue({
    timezone: "America/New_York",
    effective: {
      venueServices: [{ id: "vs", name: "Dinner", position: 0, archivedAt: null }],
      weeklySchedules: [{ id: "ws", name: "Default", isDefault: true, archivedAt: null }],
      weeklyScheduleServices: services,
      dateExceptions: [],
      availabilityBlocks: blocks,
      availabilityBlockTables: [],
    },
    sectionMembership: new Map([["patio", ["p1", "p2"]]]),
  } as never);
}

const pausedAt = async (now: string) => [...(await pausedTableIds("v1", new Date(now)))].sort();

describe("pausedTableIds (#14412)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists a table paused for the night, past midnight too, and not the next night", async () => {
    venueWith([block({})]);
    expect(await pausedAt("2026-06-05T23:00:00Z")).toEqual(["t1"]); // Friday 19:00
    expect(await pausedAt("2026-06-06T05:00:00Z")).toEqual(["t1"]); // Saturday 01:00, Friday's service
    expect(await pausedAt("2026-06-06T23:00:00Z")).toEqual([]); // Saturday 19:00
  });

  it("follows a pause that covers only part of the night", async () => {
    venueWith([block({ window: { version: 1, from: 1080, to: 1140 } })]); // 18:00 to 19:00
    expect(await pausedAt("2026-06-05T21:59:00Z")).toEqual([]);
    expect(await pausedAt("2026-06-05T22:00:00Z")).toEqual(["t1"]);
    expect(await pausedAt("2026-06-05T23:00:00Z")).toEqual([]);
  });

  it("lists every table of a paused section, and none for a closed booking channel", async () => {
    venueWith([
      block({ targetKind: "section", sectionId: "patio", tableIds: undefined }),
      block({ id: "b2", targetKind: "channel", channels: ["online"], tableIds: undefined }),
    ]);
    expect(await pausedAt("2026-06-05T23:00:00Z")).toEqual(["p1", "p2"]);
  });

  it("still applies at a venue that never set its hours", async () => {
    venueWith([block({})], []);
    expect(await pausedAt("2026-06-05T23:00:00Z")).toEqual(["t1"]);
  });

  it("lists none when the venue's settings cannot be read", async () => {
    vi.mocked(loadConfigStateV2).mockResolvedValue(null);
    expect(await pausedAt("2026-06-05T23:00:00Z")).toEqual([]);
  });
});

describe("runningTurnRules (#14819)", () => {
  const durationRules = [{ minPartySize: 1, maxPartySize: 8, durationMinutes: 45 }];
  const withRules = dinner.map((row) => ({ ...row, rules: { version: 1, durationRules } }));

  it.each([
    ["during the service", "2026-06-05T23:00:00Z", durationRules],
    ["past midnight, while it still runs", "2026-06-06T05:00:00Z", durationRules],
    ["outside it", "2026-06-05T18:00:00Z", undefined],
  ])("gives the service's own turn times %s", async (_name, now, expected) => {
    venueWith([], withRules);
    expect(await runningTurnRules("v1", new Date(now))).toEqual(expected);
  });

  it("gives none for a service without its own, or a venue with no hours", async () => {
    venueWith([]);
    expect(await runningTurnRules("v1", new Date("2026-06-05T23:00:00Z"))).toBeUndefined();
    vi.mocked(loadConfigStateV2).mockResolvedValue(null as never);
    expect(await runningTurnRules("v1", new Date("2026-06-05T23:00:00Z"))).toBeUndefined();
  });
});
