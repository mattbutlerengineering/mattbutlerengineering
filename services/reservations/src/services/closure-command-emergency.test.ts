import { describe, expect, it, vi } from "vitest";
import type { AvailabilityBlock, ClosureTargetV2 } from "@mbe/types";
import { availabilityStore, type Store } from "../test/availability-store.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { mayCloseV2 } = await import("./closure-command.js");

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const TODAY = "2026-10-25";

const tonightBlock = (
  patch: Partial<AvailabilityBlock> & Pick<AvailabilityBlock, "targetKind">
): ClosureTargetV2 => ({
  kind: "block",
  block: {
    id: "n",
    startsOn: TODAY,
    endsOn: TODAY,
    repeatWeekdays: [],
    excludedDates: [],
    source: "tonight",
    ...patch,
  } as AvailabilityBlock,
});

function makeClient(
  opts: {
    hostEmergencyClose?: boolean;
    blocks?: Record<string, unknown>[];
    tableIds?: string[];
  } = {}
) {
  const store: Store = {
    version: 4,
    dateExceptions: [],
    availabilityBlocks: opts.blocks ?? [],
    changes: [],
  };
  const { client, tx } = availabilityStore(store);
  const origVenueFind = (tx as Record<string, { findUnique: ReturnType<typeof vi.fn> }>).venue!
    .findUnique;
  origVenueFind.mockResolvedValue({
    ianaTimezone: "America/Los_Angeles",
    settings: {},
    operatingHours: null,
    availabilityVersion: store.version,
    hostEmergencyClose: opts.hostEmergencyClose ?? false,
  });
  if (opts.tableIds) {
    (
      tx as Record<string, { findMany: ReturnType<typeof vi.fn> }>
    ).table!.findMany.mockResolvedValue(opts.tableIds.map((id) => ({ id, isActive: true })));
  }
  return client;
}

describe("mayCloseV2 emergency limits", () => {
  it("always allows a Manager", async () => {
    const target = tonightBlock({
      targetKind: "venue",
      window: { version: 1, from: 0, to: 2880 },
    });
    await expect(mayCloseV2("v", true, target, NOW, makeClient())).resolves.toBe(true);
  });

  it("refuses a Host closing the whole venue tonight without the emergency grant", async () => {
    const target = tonightBlock({
      targetKind: "venue",
      window: { version: 1, from: 0, to: 2880 },
    });
    await expect(mayCloseV2("v", false, target, NOW, makeClient())).resolves.toBe(false);
    await expect(
      mayCloseV2("v", false, target, NOW, makeClient({ hostEmergencyClose: true }))
    ).resolves.toBe(true);
  });

  it("allows a Host a partial close-early or stop window", async () => {
    const closeEarly = tonightBlock({
      targetKind: "venue",
      window: { version: 1, from: 1260, to: 2880 },
    });
    const stop = tonightBlock({
      targetKind: "venue",
      window: { version: 1, from: 1140, to: 1200 },
    });
    await expect(mayCloseV2("v", false, closeEarly, NOW, makeClient())).resolves.toBe(true);
    await expect(mayCloseV2("v", false, stop, NOW, makeClient())).resolves.toBe(true);
  });

  it("refuses a Host blocking every table tonight, and allows blocking some tables", async () => {
    const allTables = tonightBlock({
      targetKind: "table",
      tableIds: ["t-1", "t-2"],
      window: null,
    });
    const oneTable = tonightBlock({
      targetKind: "table",
      tableIds: ["t-1"],
      window: null,
    });
    await expect(
      mayCloseV2("v", false, allTables, NOW, makeClient({ tableIds: ["t-1", "t-2"] }))
    ).resolves.toBe(false);
    await expect(
      mayCloseV2("v", false, oneTable, NOW, makeClient({ tableIds: ["t-1", "t-2"] }))
    ).resolves.toBe(true);
  });

  it("judges the last step of blocking all tables across stored blocks", async () => {
    const first = {
      id: "first",
      venueId: "v",
      targetKind: "table",
      venueServiceId: null,
      channels: [],
      sectionId: null,
      startsOn: new Date(`${TODAY}T00:00:00.000Z`),
      endsOn: new Date(`${TODAY}T00:00:00.000Z`),
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "tonight",
      expiresAt: null,
      guestMessage: null,
      staffNote: null,
      deletedAt: null,
      tables: [{ tableId: "t-1" }],
    };
    const second = tonightBlock({ targetKind: "table", tableIds: ["t-2"], window: null });
    await expect(
      mayCloseV2("v", false, second, NOW, makeClient({ tableIds: ["t-1", "t-2"], blocks: [first] }))
    ).resolves.toBe(false);
  });

  it("allows a Host pausing online while phone remains open", async () => {
    const pauseOnline = tonightBlock({
      targetKind: "channel",
      channels: ["online"],
      window: null,
    });
    await expect(mayCloseV2("v", false, pauseOnline, NOW, makeClient())).resolves.toBe(true);
  });

  it("refuses a Host pausing both online and phone without the emergency grant", async () => {
    const pauseAll = tonightBlock({
      targetKind: "channel",
      channels: ["online", "phone"],
      window: null,
    });
    await expect(mayCloseV2("v", false, pauseAll, NOW, makeClient())).resolves.toBe(false);
  });

  it("allows a Host with the grant to create today's closed exception, not another day", async () => {
    const todayExc: ClosureTargetV2 = {
      kind: "exception",
      exception: { id: "e1", kind: "closed", source: "manual", startsOn: TODAY, endsOn: TODAY },
    };
    const tomorrowExc: ClosureTargetV2 = {
      kind: "exception",
      exception: {
        id: "e2",
        kind: "closed",
        source: "manual",
        startsOn: "2026-10-26",
        endsOn: "2026-10-26",
      },
    };
    await expect(
      mayCloseV2("v", false, todayExc, NOW, makeClient({ hostEmergencyClose: true }))
    ).resolves.toBe(true);
    await expect(
      mayCloseV2("v", false, tomorrowExc, NOW, makeClient({ hostEmergencyClose: true }))
    ).resolves.toBe(false);
  });
});
