import { describe, expect, it, vi } from "vitest";
import type {
  AvailabilityBlock,
  ClosureTargetV2,
  CreateClosureV2Body,
  DateException,
} from "@mbe/types";
import { availabilityStore, type Store } from "../test/availability-store.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { createClosureV2, reopenClosureV2 } = await import("./closure-command.js");

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const MANAGER = { isManager: true, actorId: "mgr-1", actorName: "Mia" };

/** The store fake plus the closure-side tables a booking-free closure touches. */
function fake(store: Store) {
  const { client, tx } = availabilityStore(store);
  Object.assign(tx, {
    closureOutcome: {
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => []),
      createMany: vi.fn(async () => ({ count: 0 })),
    },
    reservationHold: { findMany: vi.fn(async () => []) },
    reservationEvent: { create: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
  });
  return client;
}

const closedException = (patch: Partial<DateException> = {}): DateException =>
  ({
    id: "c-new",
    kind: "closed",
    source: "manual",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    ...patch,
  }) as DateException;

const createBody = (target: ClosureTargetV2): CreateClosureV2Body => ({
  expectedVersion: 4,
  target,
  decisions: [],
});

const storedException = (id: string, startsOn: string, endsOn: string, patch: object = {}) => ({
  id,
  venueId: "v",
  kind: "closed",
  source: "manual",
  startsOn: new Date(`${startsOn}T00:00:00.000Z`),
  endsOn: new Date(`${endsOn}T00:00:00.000Z`),
  useScheduleId: null,
  services: null,
  pacingCap: null,
  expiresAt: null,
  guestMessage: null,
  staffNote: null,
  deletedAt: null,
  ...patch,
});

const storedTableBlock = (id: string, startsOn: string, endsOn: string, tableIds: string[]) => ({
  id,
  venueId: "v",
  targetKind: "table",
  venueServiceId: null,
  channels: [],
  sectionId: null,
  startsOn: new Date(`${startsOn}T00:00:00.000Z`),
  endsOn: new Date(`${endsOn}T00:00:00.000Z`),
  repeatWeekdays: [],
  excludedDates: [],
  window: null,
  source: "manual",
  expiresAt: null,
  guestMessage: null,
  staffNote: null,
  deletedAt: null,
  tables: tableIds.map((tableId) => ({ tableId })),
});

const NO_ROWS = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
};

const excJson = (id: string, startsOn: string, endsOn: string): DateException => ({
  id,
  kind: "closed",
  source: "manual",
  startsOn,
  endsOn,
});

const tableBlockJson = (
  id: string,
  startsOn: string,
  endsOn: string,
  tableIds: string[]
): AvailabilityBlock => ({
  id,
  targetKind: "table",
  tableIds,
  startsOn,
  endsOn,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
});

describe("closure audit rows (V2)", () => {
  it("refuses a one-date reopen whose pieces name a table the venue no longer has", async () => {
    const store: Store = {
      version: 4,
      dateExceptions: [],
      availabilityBlocks: [storedTableBlock("b-old", "2026-12-24", "2026-12-26", ["t-gone"])],
      changes: [],
    };
    const seen: ClosureTargetV2 = {
      kind: "block",
      block: tableBlockJson("b-old", "2026-12-24", "2026-12-26", ["t-gone"]),
    };
    const outcome = await reopenClosureV2(
      {
        venueId: "v",
        ruleId: "b-old",
        caller: MANAGER,
        tellCancelledGuests: false,
        now: NOW,
        date: "2026-12-25",
        seen,
      },
      fake(store)
    );

    expect(outcome).toMatchObject({
      kind: "invalid",
      issues: [{ code: "unknown_reference" }, { code: "unknown_reference" }],
    });
    expect(store.changes).toEqual([]);
  });

  it("writes the whole create row", async () => {
    const store: Store = { version: 4, dateExceptions: [], availabilityBlocks: [], changes: [] };
    const outcome = await createClosureV2(
      {
        venueId: "v",
        caller: MANAGER,
        body: createBody({ kind: "exception", exception: closedException() }),
        idempotencyKey: "k-1",
        now: NOW,
      },
      fake(store)
    );

    expect(outcome).toMatchObject({ kind: "saved", result: { ruleId: "c-new", version: 5 } });
    expect(store.changes).toEqual([EXPECTED_CREATE]);
  });

  it("writes the whole row of a whole-rule reopen", async () => {
    const store: Store = {
      version: 4,
      dateExceptions: [storedException("c-old", "2026-12-24", "2026-12-26")],
      availabilityBlocks: [],
      changes: [],
    };
    const outcome = await reopenClosureV2(
      { venueId: "v", ruleId: "c-old", caller: MANAGER, tellCancelledGuests: false, now: NOW },
      fake(store)
    );

    expect(outcome).toMatchObject({ kind: "reopened", result: { version: 5 } });
    expect(store.changes).toEqual([EXPECTED_REOPEN]);
  });

  it("writes the whole row of a one-date reopen, linked to its day", async () => {
    const store: Store = {
      version: 4,
      dateExceptions: [storedException("c-old", "2026-12-24", "2026-12-26")],
      availabilityBlocks: [],
      changes: [],
    };
    const seen: ClosureTargetV2 = {
      kind: "exception",
      exception: excJson("c-old", "2026-12-24", "2026-12-26"),
    };
    const outcome = await reopenClosureV2(
      {
        venueId: "v",
        ruleId: "c-old",
        caller: MANAGER,
        tellCancelledGuests: false,
        now: NOW,
        date: "2026-12-25",
        seen,
      },
      fake(store)
    );

    expect(outcome).toMatchObject({ kind: "reopened", result: { version: 5 } });
    expect(store.changes).toEqual([EXPECTED_REOPEN_ONE_DATE]);
  });
});

const AT = {
  venueId: "v",
  actorId: "mgr-1",
  actorName: "Mia",
  at: NOW,
  notifiedGuests: false,
  version: 5,
};

const EXPECTED_CREATE = {
  ...AT,
  kind: "closure",
  summary: "Closure saved for 2026-12-24: 0 cancelled, 0 moved, 0 kept",
  summaryDetail: {
    code: "closure_saved",
    cancelled: 0,
    moved: 0,
    kept: 0,
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
  },
  affectedFrom: new Date("2026-12-24T00:00:00.000Z"),
  affectedTo: new Date("2026-12-24T00:00:00.000Z"),
  inverse: {
    version: 2,
    operatingHours: null,
    remove: { ...NO_ROWS, dateExceptions: ["c-new"] },
    restore: NO_ROWS,
    closure: {
      ruleId: "c-new",
      ownerKind: "exception",
      idempotencyKey: "k-1",
      version: 5,
      outcome: {
        cancelled: 0,
        moved: 0,
        kept: 0,
        closeEarly: false,
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
      },
      counts: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    },
  },
};

const RESTORED_OLD = {
  id: "c-old",
  kind: "closed",
  source: "manual",
  startsOn: "2026-12-24",
  endsOn: "2026-12-26",
  holidayKey: undefined,
  guestMessage: null,
  staffNote: null,
  expiresAt: null,
  deletedAt: null,
};

const EXPECTED_REOPEN = {
  ...AT,
  kind: "reopen",
  summary: "Closure reopened (2026-12-24)",
  summaryDetail: { code: "closure_reopened", startsOn: "2026-12-24", endsOn: "2026-12-26" },
  affectedFrom: new Date("2026-12-24T00:00:00.000Z"),
  affectedTo: new Date("2026-12-26T00:00:00.000Z"),
  inverse: {
    version: 2,
    operatingHours: null,
    remove: NO_ROWS,
    restore: { ...NO_ROWS, dateExceptions: [RESTORED_OLD] },
  },
};

const EXPECTED_REOPEN_ONE_DATE = {
  ...AT,
  kind: "reopen",
  summary: "Closure reopened (2026-12-25)",
  summaryDetail: { code: "closure_reopened", startsOn: "2026-12-25", endsOn: "2026-12-25" },
  affectedFrom: new Date("2026-12-25T00:00:00.000Z"),
  affectedTo: new Date("2026-12-25T00:00:00.000Z"),
  inverse: {
    version: 2,
    operatingHours: null,
    remove: { ...NO_ROWS, dateExceptions: [expect.any(String), expect.any(String)] },
    restore: { ...NO_ROWS, dateExceptions: [RESTORED_OLD] },
  },
};
