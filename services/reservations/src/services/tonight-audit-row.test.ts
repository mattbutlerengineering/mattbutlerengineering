import { describe, expect, it, vi } from "vitest";
import type { SetTonightBody } from "@mbe/types";
import { availabilityStore, type Store } from "../test/availability-store.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { setTonight, endTonight } = await import("./tonight-command.js");

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const HOST = { isManager: false, actorId: "host-1", actorName: "Hana" };

const body = (change: SetTonightBody["change"], patch: Partial<SetTonightBody> = {}) =>
  ({ expectedVersion: 4, ruleId: "t-new", change, decisions: [], ...patch }) as SetTonightBody;

describe("Tonight audit rows (V2)", () => {
  it("writes the whole set row for a pause", async () => {
    const store: Store = { version: 4, dateExceptions: [], availabilityBlocks: [], changes: [] };
    await setTonight(
      { venueId: "v", caller: HOST, body: body({ type: "pause_online" }), now: NOW },
      availabilityStore(store).client,
      { createClosureV2: vi.fn() as never }
    );

    expect(store.changes).toEqual([EXPECTED_SET]);
  });

  it("writes the whole end row, version bumped from the current one", async () => {
    const store: Store = { version: 4, dateExceptions: [], availabilityBlocks: [], changes: [] };
    const { client, tx } = availabilityStore(store);
    const origCreate = tx.availabilityBlock.create;
    tx.availabilityBlock.create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const win =
        data["window"] && typeof data["window"] === "object" && "from" in data["window"]
          ? data["window"]
          : null;
      return origCreate({ data: { ...data, window: win } });
    });
    await setTonight(
      { venueId: "v", caller: HOST, body: body({ type: "pause_online" }), now: NOW },
      client,
      { createClosureV2: vi.fn() as never }
    );

    const ended = await endTonight(
      { venueId: "v", ruleId: "t-new", caller: HOST, now: NOW },
      client
    );

    expect(ended).toMatchObject({ kind: "ended", result: { version: 6 } });
    expect(store.changes[1]).toEqual(EXPECTED_END);
  });
});

const NO_ROWS = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
};

const EXPECTED_SET = {
  venueId: "v",
  actorId: "host-1",
  actorName: "Hana",
  at: NOW,
  kind: "tonight",
  summary: "Tonight: online booking paused",
  summaryDetail: { code: "tonight_pause_online" },
  affectedFrom: new Date("2026-10-25T00:00:00.000Z"),
  affectedTo: new Date("2026-10-25T00:00:00.000Z"),
  inverse: {
    version: 2,
    operatingHours: null,
    remove: { ...NO_ROWS, availabilityBlocks: ["t-new"] },
    restore: NO_ROWS,
    tonight: { ruleId: "t-new", version: 5 },
  },
  version: 5,
};

const EXPECTED_END = {
  venueId: "v",
  actorId: "host-1",
  actorName: "Hana",
  at: NOW,
  kind: "tonight_end",
  summary: "Tonight change ended",
  summaryDetail: { code: "tonight_ended" },
  affectedFrom: new Date("2026-10-25T00:00:00.000Z"),
  affectedTo: new Date("2026-10-25T00:00:00.000Z"),
  inverse: {
    version: 2,
    operatingHours: null,
    remove: NO_ROWS,
    restore: {
      ...NO_ROWS,
      availabilityBlocks: [
        {
          id: "t-new",
          targetKind: "channel",
          channels: ["online"],
          startsOn: "2026-10-25",
          endsOn: "2026-10-25",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "tonight",
          expiresAt: "2026-10-26T07:00:00.000Z",
          guestMessage: null,
          staffNote: null,
          deletedAt: null,
        },
      ],
    },
  },
  version: 6,
};
