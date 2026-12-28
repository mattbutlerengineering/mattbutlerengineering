import { describe, it, expect, vi } from "vitest";
import type { ToolSet } from "ai";
import type { FastifyBaseLogger } from "fastify";
import { createAvailabilityTools } from "./gen-agent-availability-tools.js";
import { createBriefingTools } from "./gen-agent-briefing-tools.js";
import { createClosureTools } from "./gen-agent-closure-tools.js";
import { createFloorPlanTools } from "./gen-agent-floor-plan-tools.js";
import { createGuestTools } from "./gen-agent-guest-tools.js";
import { createMenuTools } from "./gen-agent-menu-tools.js";
import { createMenuStructureTools } from "./gen-agent-menu-structure-tools.js";
import { createPauseTools } from "./gen-agent-pause-tools.js";
import { createScheduleTools } from "./gen-agent-schedule-tools.js";
import { createSettingsTools } from "./gen-agent-settings-tools.js";
import { createWaitlistTools } from "./gen-agent-waitlist-tools.js";
import { resultReportsFailure } from "./gen-runner.js";
import { NOT_EXECUTED, type ApiClient } from "./gen-tool-support.js";

/** The typed write outcome on each write tool family (#11326). */

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const context = { venueId: "venue-1", timeZone: "UTC" };

function problem(status: number, detail = "Refused.", extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail, ...extra },
  });
}

const timedOut = () => new DOMException("The operation timed out.", "TimeoutError");

const resolves = (value: unknown) => vi.fn().mockResolvedValue(value);
const rejects = (error: unknown) => vi.fn().mockRejectedValue(error);

const asApi = (mock: object) => mock as unknown as ApiClient;

function run(tools: ToolSet, name: string, input: unknown) {
  const execute = tools[name]!.execute as (input: unknown, ctx: unknown) => Promise<unknown>;
  return execute(input, toolCtx);
}

/** A failure before any write: released, says so, and never "may have been saved". */
function expectNothingChanged(result: unknown) {
  expect(result).toMatchObject({
    outcome: "not-executed",
    [NOT_EXECUTED]: true,
    error: expect.stringContaining("Nothing was changed."),
  });
  expect(result).not.toHaveProperty("unsure");
}

describe("availability tools", () => {
  const state = {
    config: {
      venueServices: [],
      weeklySchedules: [],
      weeklyScheduleServices: [],
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    },
    version: 3,
  };
  const undoable = { id: "change-1", summary: "Paused online booking", at: "2026-01-01T00:00:00Z" };

  const tools = (availability: object) =>
    createAvailabilityTools(
      log,
      asApi({ availability: { getConfigV2: resolves(state), ...availability } }),
      context
    );
  const pause = (availability: object) =>
    run(tools(availability), "change_tonight_availability", { change: "pause_online" });
  const undo = (availability: object) =>
    run(
      tools({ listChanges: resolves({ items: [], undoable }), ...availability }),
      "undo_availability_change",
      { summary: undoable.summary }
    );

  it("types a change that went through as saved", async () => {
    const setTonight = resolves({ serviceDate: "2026-01-01", expiresAt: null });

    expect(await pause({ setTonight })).toMatchObject({ applied: true, outcome: "saved" });
    expect(await undo({ revertChange: resolves({}) })).toMatchObject({
      undone: true,
      outcome: "saved",
    });
  });

  it("types a write the server never answered as unsure, never saved or not-executed", async () => {
    const unsure = {
      error:
        "Couldn't confirm the change was saved. Check list_tonight_changes before trying again.",
      unsure: true,
      outcome: "unsure",
    };

    expect(await pause({ setTonight: rejects(timedOut()) })).toEqual(unsure);
    expect(await undo({ revertChange: rejects(timedOut()) })).toEqual(unsure);
  });

  it("types a refused write as refused, keeping its own wording", async () => {
    const result = await pause({
      setTonight: rejects(problem(409, "Stale.", { code: "version-conflict" })),
    });

    expect(result).toEqual({
      refused: true,
      code: "version-conflict",
      error:
        "Availability changed since it was read, so nothing was saved. Check the current Tonight changes and ask the user to confirm again.",
      outcome: "refused",
    });
  });

  it("keeps the wording of a read that failed before any write", async () => {
    expect(await pause({ getConfigV2: rejects(timedOut()) })).toEqual({
      error: "Couldn't make the change right now. Ask the user to try again shortly.",
      outcome: "not-executed",
      [NOT_EXECUTED]: true,
    });
    expect(await pause({ getConfigV2: rejects(problem(404, "No venue.")) })).toEqual({
      refused: true,
      error: "No venue. Nothing was changed.",
      outcome: "refused",
      [NOT_EXECUTED]: true,
    });
  });

  it("types an answer given without writing as not-executed", async () => {
    const result = await run(tools({}), "end_tonight_change", { change: "pause_online" });

    expect(result).toEqual({
      error: "No pause online change is in force tonight.",
      outcome: "not-executed",
      [NOT_EXECUTED]: true,
    });
  });
});

describe("briefing tools", () => {
  const move = {
    id: "move-1",
    kind: "seat",
    waitlistEntryId: "wait-1",
    partyLabel: "Rivera",
    partySize: 2,
    toTableId: "table-1",
    toTableName: "12",
  };

  const approve = (reservations: object, waitlist: object = {}) =>
    run(
      createBriefingTools(
        log,
        asApi({
          reservations: {
            getAutopilotProposals: resolves({ moves: [move] }),
            ...reservations,
          },
          waitlist,
        }),
        context
      ),
      "approve_autopilot_move",
      { moveId: "move-1", party: "Rivera", to: "12" }
    );

  it("types an applied move as saved, also when only the waitlist row is stale", async () => {
    expect(await approve({ walkIn: resolves({}) }, { seat: resolves({}) })).toMatchObject({
      seated: true,
      outcome: "saved",
    });
    expect(await approve({ walkIn: resolves({}) }, { seat: rejects(timedOut()) })).toMatchObject({
      seated: true,
      waitlistStale: true,
      outcome: "saved",
    });
  });

  it("types a walk-in the server never answered as unsure", async () => {
    expect(await approve({ walkIn: rejects(timedOut()) })).toEqual({
      error:
        "Couldn't confirm the change was saved. Check list_today_reservations before trying again.",
      unsure: true,
      outcome: "unsure",
    });
  });

  it("types a move that no longer holds as not-executed", async () => {
    const result = await approve({ getAutopilotProposals: resolves({ moves: [] }) });

    expect(result).toMatchObject({ outcome: "not-executed", [NOT_EXECUTED]: true });
  });
});

describe("closure tools", () => {
  const closure = {
    id: "rule-1",
    kind: "closed",
    startsOn: "2099-01-05",
    endsOn: "2099-01-05",
    source: "manual",
  };
  const noImpact = { reservations: 0, covers: 0, groups: [] };

  const tools = (availability: object, dateExceptions: readonly object[] = []) =>
    createClosureTools(
      log,
      asApi({
        availability: {
          getConfigV2: resolves({
            config: {
              venueServices: [],
              weeklySchedules: [],
              weeklyScheduleServices: [],
              dateExceptions,
              availabilityBlocks: [],
              availabilityBlockTables: [],
            },
            version: 3,
          }),
          getClosureImpactV2: resolves(noImpact),
          listClosures: resolves([]),
          ...availability,
        },
      }),
      context
    );
  const close = (availability: object) =>
    run(tools(availability), "close_dates", { scope: "whole_venue", date: "2099-01-05" });

  async function reopen(availability: object) {
    const built = tools(availability, [closure]);
    const listed = (await run(built, "list_closures", {})) as {
      closures: { readAs: string }[];
    };
    return run(built, "reopen_closure", {
      from: closure.startsOn,
      to: closure.endsOn,
      scope: "whole_venue",
      tellCancelledGuests: false,
      readAs: listed.closures[0]!.readAs,
    });
  }

  it("types a closure or reopen that went through as saved", async () => {
    expect(await close({ createClosureV2: resolves({}) })).toMatchObject({
      saved: true,
      outcome: "saved",
    });
    expect(await reopen({ reopenClosureV2: resolves({}) })).toMatchObject({
      reopened: true,
      outcome: "saved",
    });
  });

  it("types a write the server never answered as unsure", async () => {
    const unsure = { unsure: true, outcome: "unsure" };
    const closed = await close({ createClosureV2: rejects(timedOut()) });
    const reopened = await reopen({ reopenClosureV2: rejects(timedOut()) });

    for (const result of [closed, reopened]) {
      expect(result).toMatchObject(unsure);
      expect(result).not.toHaveProperty(NOT_EXECUTED);
    }
  });

  it("types a refused write as refused", async () => {
    const result = await close({ createClosureV2: rejects(problem(409, "Nope.")) });

    expect(result).toEqual({
      refused: true,
      error: "Nope. Nothing was changed.",
      outcome: "refused",
    });
  });

  it("releases a reopen the server answered with a version conflict", async () => {
    const result = await reopen({
      reopenClosureV2: rejects(problem(409, "Stale.", { code: "version-conflict" })),
    });

    expect(result).toMatchObject({ changed: true, outcome: "refused", [NOT_EXECUTED]: true });
  });

  it("types an answer given without writing as not-executed", async () => {
    const affected = { reservations: 1, covers: 2, groups: [{ date: "2099-01-05" }] };

    expect(await close({ getClosureImpactV2: resolves(affected) })).toMatchObject({
      needsDecisions: true,
      outcome: "not-executed",
      [NOT_EXECUTED]: true,
    });
  });

  it("types a check or read that failed before the write as nothing changed", async () => {
    const createClosureV2 = vi.fn();
    const reopenClosureV2 = vi.fn();
    const down = rejects(timedOut());
    const special = {
      date: "2099-01-05",
      service: "Dinner",
      opensAt: "16:00",
      lastSeating: "21:00",
      closesAt: "22:00",
    };
    const reopenInput = {
      from: closure.startsOn,
      to: closure.endsOn,
      scope: "whole_venue",
      tellCancelledGuests: false,
      readAs: "x",
    };

    const results = [
      await close({ getClosureImpactV2: down, createClosureV2 }),
      await close({ getConfigV2: down, createClosureV2 }),
      await run(tools({ getConfigV2: down, createClosureV2 }), "set_special_hours", special),
      await run(tools({ getConfigV2: down, reopenClosureV2 }), "reopen_closure", reopenInput),
    ];

    for (const result of results) expectNothingChanged(result);
    expect(createClosureV2).not.toHaveBeenCalled();
    expect(reopenClosureV2).not.toHaveBeenCalled();
  });
});

describe("floor plan tools", () => {
  const plans = [
    { id: "plan-1", name: "Main", isActive: true, tables: [] },
    { id: "plan-2", name: "Patio", isActive: false, tables: [] },
  ];
  const activate = (floorPlan: string, floorPlans: object) =>
    run(
      createFloorPlanTools(
        log,
        asApi({ floorPlans: { list: resolves({ data: plans }), ...floorPlans } }),
        context
      ),
      "activate_floor_plan",
      { floorPlan }
    );

  it("types a switch as saved, and one the server never answered as unsure", async () => {
    expect(await activate("Patio", { setActive: resolves({}) })).toMatchObject({
      outcome: "saved",
    });
    expect(await activate("Patio", { setActive: rejects(timedOut()) })).toEqual({
      error: "Couldn't confirm the change was saved. Check list_floor_plans before trying again.",
      unsure: true,
      outcome: "unsure",
    });
  });

  it("types an already active plan as not-executed, which is still not a failure", async () => {
    const result = await activate("Main", {});

    expect(result).toEqual({
      alreadyActive: true,
      floorPlan: "Main",
      unchanged: true,
      outcome: "not-executed",
      [NOT_EXECUTED]: true,
    });
    expect(resultReportsFailure(result)).toBe(false);
  });
});

describe("guest tools", () => {
  const guest = { id: "guest-1", venueId: "venue-1", name: "Rivera", tags: [] };
  const lapsing = [{ guestId: "guest-1", name: "Rivera" }];
  const tools = (guests: object) =>
    createGuestTools(
      log,
      asApi({
        guests: { search: resolves({ data: [guest] }), getLapsing: resolves(lapsing), ...guests },
      }),
      context
    );
  const writes = [
    ["add_guest", { name: "Rivera", phone: "555" }, "findOrCreate", guest],
    ["update_guest", { guest: "Rivera", notes: "Window" }, "update", guest],
    ["add_guest_note", { guest: "Rivera", text: "Window" }, "addNote", {}],
    ["send_win_back", { guest: "Rivera" }, "sendWinBack", { sent: true }],
  ] as const;

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method, answer) => {
    const outcomeWhen = async (write: unknown) =>
      (await run(tools({ [method]: write }), name, input)) as Record<string, unknown>;

    expect(await outcomeWhen(resolves(answer))).toMatchObject({ outcome: "saved" });
    expect(await outcomeWhen(rejects(problem(409)))).toMatchObject({
      outcome: "refused",
      refused: true,
    });
    const unanswered = await outcomeWhen(rejects(timedOut()));
    expect(unanswered).toMatchObject({ outcome: "unsure", unsure: true });
    expect(unanswered).not.toHaveProperty(NOT_EXECUTED);
  });

  it("keeps the win-back's own wording for a send the server never answered", async () => {
    const result = await run(tools({ sendWinBack: rejects(timedOut()) }), "send_win_back", {
      guest: "Rivera",
    });

    expect(result).toMatchObject({
      error: expect.stringContaining("Couldn't confirm the win-back message to Rivera was sent."),
    });
  });

  it("types a message the server answered it didn't send as refused, never saved", async () => {
    const result = await run(tools({ sendWinBack: resolves({ sent: false }) }), "send_win_back", {
      guest: "Rivera",
    });

    expect(result).toMatchObject({ sent: false, outcome: "refused", [NOT_EXECUTED]: true });
    expect(resultReportsFailure(result)).toBe(true);
  });
});

/** One write tool: how to call it, and the api method that is its write. */
type WriteCase = readonly [name: string, input: object, method: string];

/** A write tool's outcomes: it went through, was refused, or was never answered. */
async function expectSentOutcomes(call: (write: unknown) => Promise<unknown>) {
  expect(await call(resolves({}))).toMatchObject({ outcome: "saved" });
  expect(await call(rejects(problem(409)))).toMatchObject({ outcome: "refused", refused: true });
  const unanswered = await call(rejects(timedOut()));
  expect(unanswered).toMatchObject({ outcome: "unsure", unsure: true });
  expect(unanswered).not.toHaveProperty(NOT_EXECUTED);
}

const notExecutedResult = { outcome: "not-executed", [NOT_EXECUTED]: true };

const menuSections = [
  { id: "s1", name: "Mains", items: [{ id: "i1", name: "Soup", status: "AVAILABLE" }] },
];
const menuReads = {
  list: resolves([{ id: "m1", name: "Dinner", slug: "dinner" }]),
  getById: resolves({ name: "Dinner", sections: menuSections }),
};

describe("menu tools", () => {
  const tools = (menus: object) =>
    createMenuTools(
      log,
      asApi({
        venues: { get: resolves({ currencyCode: "USD" }) },
        menus: { ...menuReads, ...menus },
      }),
      context
    );
  const writes: readonly WriteCase[] = [
    [
      "set_menu_item_availability",
      { menu: "Dinner", item: "Soup", availability: "sold_out" },
      "updateItem",
    ],
    ["update_menu_item", { menu: "Dinner", item: "Soup", price: "9" }, "updateItem"],
  ];

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method) => {
    await expectSentOutcomes((write) => run(tools({ [method]: write }), name, input));
  });

  it("types an unknown item and a failed read as not-executed", async () => {
    const input = { menu: "Dinner", item: "Stew", price: "9" };

    expect(await run(tools({}), "update_menu_item", input)).toMatchObject(notExecutedResult);
    expect(
      await run(tools({ list: rejects(timedOut()) }), "update_menu_item", input)
    ).toMatchObject(notExecutedResult);
  });
});

describe("menu structure tools", () => {
  const tools = (menus: object) =>
    createMenuStructureTools(log, asApi({ menus: { ...menuReads, ...menus } }), context);
  const writes: readonly WriteCase[] = [
    ["create_menu", { name: "Lunch" }, "create"],
    ["reorder_menu_sections", { menu: "Dinner", sections: ["Mains"] }, "reorderSections"],
    ["reorder_menu_items", { menu: "Dinner", section: "Mains", items: ["Soup"] }, "reorderItems"],
  ];

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method) => {
    await expectSentOutcomes((write) => run(tools({ [method]: write }), name, input));
  });

  it("types a menu that already exists as not-executed", async () => {
    expect(await run(tools({}), "create_menu", { name: "Dinner" })).toMatchObject(
      notExecutedResult
    );
  });
});

describe("pause tools", () => {
  const online = {
    id: "rule-1",
    targetKind: "channel",
    channels: ["online"],
    source: "pause",
    startsOn: "2026-01-01",
    endsOn: null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
  };
  const tablePause = {
    id: "rule-2",
    targetKind: "table",
    tableIds: ["t1"],
    source: "pause",
    startsOn: "2026-01-01",
    endsOn: null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
  };
  const config = (...availabilityBlocks: object[]) =>
    resolves({
      config: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks,
        availabilityBlockTables: [],
      },
      version: 3,
    });
  const tools = (availability: object) =>
    createPauseTools(
      log,
      asApi({
        availability: {
          getConfigV2: config(),
          getClosureImpactV2: resolves({ reservations: 0, covers: 0, groups: [] }),
          ...availability,
        },
        tables: { list: resolves({ data: [{ id: "t1", tableNumber: "12" }] }) },
      }),
      context
    );
  const writes = [
    ["pause_online_booking", { until: "until reopened" }, "createClosureV2", config()],
    ["resume_online_booking", {}, "reopenClosureV2", config(online)],
    ["pause_tables", { tables: ["12"], until: "until reopened" }, "createClosureV2", config()],
    ["resume_tables", { tables: ["12"] }, "reopenClosureV2", config(tablePause)],
  ] as const;

  it.each(writes)(
    "types %s as saved, refused or unsure",
    async (name, input, method, getConfigV2) => {
      await expectSentOutcomes((write) =>
        run(tools({ getConfigV2, [method]: write }), name, input)
      );
    }
  );

  it.each(writes)("types %s's failed read as nothing changed", async (name, input, method) => {
    const write = vi.fn();
    const result = await run(
      tools({ getConfigV2: rejects(timedOut()), [method]: write }),
      name,
      input
    );

    expectNothingChanged(result);
    expect(write).not.toHaveBeenCalled();
  });

  it("types a table pause's failed booking check as nothing changed", async () => {
    const createClosureV2 = vi.fn();
    const result = await run(
      tools({ getClosureImpactV2: rejects(timedOut()), createClosureV2 }),
      "pause_tables",
      { tables: ["12"], until: "until reopened" }
    );

    expectNothingChanged(result);
    expect(createClosureV2).not.toHaveBeenCalled();
  });
});

describe("schedule tools", () => {
  const row = {
    id: "wss-1",
    weeklyScheduleId: "sch-1",
    venueServiceId: "dinner",
    weekday: 1,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1320,
    seating: { version: 1, interval: 15 },
    bookingTypes: [],
  };
  const config = {
    venueServices: [{ id: "dinner", name: "Dinner" }],
    weeklySchedules: [{ id: "sch-1", name: "Default", isDefault: true }],
    weeklyScheduleServices: [row],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  };
  const tools = (availability: object) =>
    createScheduleTools(
      log,
      asApi({
        availability: {
          getConfigV2: resolves({ config, version: 3 }),
          getClosureImpactV2: resolves({ reservations: 0, covers: 0, groups: [] }),
          ...availability,
        },
      }),
      context
    );
  const hours = { service: "Dinner", opensAt: "16:00", lastSeating: "21:00", closesAt: "22:00" };
  const closeMondays = {
    scope: "whole_venue",
    weekdays: ["Monday"],
    from: "2099-01-01",
    to: "2099-01-31",
  };
  const writes: readonly WriteCase[] = [
    ["close_repeating_days", closeMondays, "createClosureV2"],
    ["set_regular_hours", hours, "saveConfigV2"],
  ];

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method) => {
    await expectSentOutcomes((write) => run(tools({ [method]: write }), name, input));
  });

  it("keeps the hours wording for a save the server never answered", async () => {
    const result = await run(
      tools({ saveConfigV2: rejects(timedOut()) }),
      "set_regular_hours",
      hours
    );

    expect(result).toEqual({
      error:
        "Couldn't confirm the new hours were saved. Check the Availability page before trying again.",
      unsure: true,
      outcome: "unsure",
    });
  });

  it.each(writes)("types %s's failed read as nothing changed", async (name, input, method) => {
    const write = vi.fn();
    const result = await run(
      tools({ getConfigV2: rejects(timedOut()), [method]: write }),
      name,
      input
    );

    expectNothingChanged(result);
    expect(write).not.toHaveBeenCalled();
  });

  it("types a repeating closure's failed booking check as nothing changed", async () => {
    const createClosureV2 = vi.fn();
    const result = await run(
      tools({ getClosureImpactV2: rejects(timedOut()), createClosureV2 }),
      "close_repeating_days",
      closeMondays
    );

    expectNothingChanged(result);
    expect(createClosureV2).not.toHaveBeenCalled();
  });
});

describe("settings tools", () => {
  const tools = (venues: object) =>
    createSettingsTools(
      log,
      asApi({ venues: { get: resolves({ name: "Bistro", settings: {} }), ...venues } }),
      context
    );
  const writes: readonly WriteCase[] = [
    ["update_venue_settings", { maxPartySize: 8 }, "update"],
    ["update_venue_profile", { name: "Cafe" }, "update"],
  ];

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method) => {
    await expectSentOutcomes((write) => run(tools({ [method]: write }), name, input));
  });

  it.each(writes)("types %s with a failed read or nothing named", async (name, input) => {
    expect(await run(tools({ get: rejects(timedOut()) }), name, input)).toMatchObject(
      notExecutedResult
    );
    expect(await run(tools({}), name, {})).toMatchObject(notExecutedResult);
  });
});

describe("waitlist tools", () => {
  const entry = { id: "w1", guestName: "Rivera", partySize: 2, status: "waiting" };
  const tools = (waitlist: object, walkIn: unknown = resolves({})) =>
    createWaitlistTools(
      log,
      asApi({
        waitlist: { list: resolves([entry]), seat: resolves({}), ...waitlist },
        tables: {
          list: resolves({ data: [{ id: "t1", tableNumber: "12", status: "AVAILABLE" }] }),
        },
        reservations: { walkIn },
      }),
      context
    );
  const party = { guestName: "Rivera" };
  const writes: readonly WriteCase[] = [
    ["add_to_waitlist", { guestName: "Chen", partySize: 2, guestPhone: "555" }, "create"],
    ["notify_waitlist_party", party, "notify"],
    ["remove_from_waitlist", party, "cancel"],
  ];

  it.each(writes)("types %s as saved, refused or unsure", async (name, input, method) => {
    await expectSentOutcomes((write) => run(tools({ [method]: write }), name, input));
  });

  const seat = { ...party, table: "12" };

  it("types a seating as saved, refused or unsure by its walk-in", async () => {
    await expectSentOutcomes((walkIn) => run(tools({}, walkIn), "seat_waitlist_party", seat));
  });

  it("types a seating whose waitlist row is stale as saved", async () => {
    const result = await run(tools({ seat: rejects(timedOut()) }), "seat_waitlist_party", seat);

    expect(result).toMatchObject({ seated: true, waitlistStale: true, outcome: "saved" });
  });

  it("types a party that isn't waiting as not-executed", async () => {
    expect(await run(tools({}), "remove_from_waitlist", { guestName: "Nobody" })).toMatchObject(
      notExecutedResult
    );
  });
});
