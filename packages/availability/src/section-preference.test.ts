import { describe, it, expect } from "vitest";
import {
  expandSectionRules,
  filterSuitableCombinations,
  filterSuitableTables,
  judge,
  listSlots,
  runPipeline,
  shadowJudge,
  shadowListSlots,
  shadowTraceDay,
  traceDay,
  type BookingSnapshot,
  type EngineTable,
  type EngineTableCombination,
} from "./index.js";

const DAY = "2026-06-15"; // Monday
const NOW = new Date("2026-06-15T12:00:00.000Z");
const SLOT_1800 = new Date(`${DAY}T18:00:00.000Z`);

const TABLES: EngineTable[] = [
  {
    id: "patio-1",
    name: "Patio 1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    isActive: true,
    priority: 1,
    sectionId: "sec-patio",
  },
  {
    id: "patio-2",
    name: "Patio 2",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    isActive: true,
    priority: 1,
    sectionId: "sec-patio",
  },
  {
    id: "main-1",
    name: "Main 1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    isActive: true,
    priority: 0,
    sectionId: "sec-main",
  },
  {
    id: "unassigned-1",
    name: "Bar 1",
    capacity: 2,
    minCovers: 1,
    maxCovers: 2,
    isActive: true,
    priority: 0,
    sectionId: null,
  },
];

const PATIO_COMBO: EngineTableCombination = {
  id: "combo-patio",
  name: "Patio 1 + 2",
  tableIds: ["patio-1", "patio-2"],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
};

const CROSS_SECTION_COMBO: EngineTableCombination = {
  id: "combo-cross",
  name: "Patio 1 + Main 1",
  tableIds: ["patio-1", "main-1"],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
};

function makeSnapshot(overrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    timezone: "UTC",
    config: {
      venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
      schedules: [{ id: "sched-1", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        {
          id: "ss-1",
          scheduleId: "sched-1",
          venueServiceId: "svc-dinner",
          opensAt: 18 * 60,
          lastSeatingAt: 20 * 60,
          closesAt: 22 * 60,
          seating: { version: 1, interval: 60 },
          bookingTypes: ["online", "phone"],
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          dayHours: { version: 1, sets: [] },
        },
      ],
      assignments: [
        { id: "sa-1", scheduleId: "sched-1", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [],
    },
    tables: TABLES,
    reservations: [],
    holds: [],
    settings: { maxPartySize: 12 },
    ...overrides,
  };
}

describe("Section preference in table fit (#10485)", () => {
  it("filters suitable tables strictly to the named section", () => {
    expect(filterSuitableTables(TABLES, 2, "sec-patio").map((t) => t.id)).toEqual([
      "patio-1",
      "patio-2",
    ]);
    expect(filterSuitableTables(TABLES, 2, "sec-main").map((t) => t.id)).toEqual(["main-1"]);
    expect(filterSuitableTables(TABLES, 2, "sec-unknown")).toEqual([]);
    expect(filterSuitableTables(TABLES, 2)).toHaveLength(4);
  });

  it("listSlots counts only tables in the named section; free tables elsewhere give no_table", () => {
    const snap = makeSnapshot({
      reservations: [
        {
          id: "r1",
          tableId: "patio-1",
          startTime: SLOT_1800,
          endTime: new Date(`${DAY}T20:00:00.000Z`),
          partySize: 2,
        },
        {
          id: "r2",
          tableId: "patio-2",
          startTime: SLOT_1800,
          endTime: new Date(`${DAY}T20:00:00.000Z`),
          partySize: 2,
        },
      ],
    });

    // Without sectionId: Main 1 and Bar 1 are free -> slot is available
    const unrestricted = listSlots(snap, DAY, 2, "online", NOW);
    expect(unrestricted[0]?.available).toBe(true);
    expect(unrestricted[0]?.tables.map((t) => t.id)).toEqual(["main-1", "unassigned-1"]);

    // With sec-patio: both patio tables booked -> no_table even though Main 1 is free
    const patioOnly = listSlots(snap, DAY, 2, "online", NOW, "sec-patio");
    expect(patioOnly[0]?.available).toBe(false);
    expect(patioOnly[0]?.reason).toBe("no_table");
    expect(patioOnly[0]?.tables).toEqual([]);

    // Pipeline Gate 8 stops with no_table and includes sectionId in gate facts
    const pipe = runPipeline(
      snap,
      { start: SLOT_1800, partySize: 2, channel: "online", sectionId: "sec-patio" },
      NOW
    );
    expect(pipe.outcome).toBe("unavailable");
    expect(pipe.code).toBe("no_table");
    expect(pipe.stoppedAt).toBe(8);
    const gate8 = pipe.steps.find((s) => s.gate === "capacity");
    expect(gate8?.facts.sectionId).toBe("sec-patio");

    // Legacy judge agrees
    expect(
      judge(
        snap,
        { start: SLOT_1800, partySize: 2, channel: "online", sectionId: "sec-patio" },
        NOW
      )
    ).toEqual({ kind: "hard", reason: "conflict" });
  });

  it("includes combinations only when all constituent tables belong to the named section", () => {
    expect(
      filterSuitableCombinations([PATIO_COMBO, CROSS_SECTION_COMBO], TABLES, 6, "sec-patio").map(
        (c) => c.id
      )
    ).toEqual(["combo-patio"]);
    expect(
      filterSuitableCombinations([PATIO_COMBO, CROSS_SECTION_COMBO], TABLES, 6, "sec-main")
    ).toEqual([]);
    expect(filterSuitableCombinations([PATIO_COMBO, CROSS_SECTION_COMBO], TABLES, 6)).toHaveLength(
      2
    );

    const crossOnlySnap = makeSnapshot({ combinations: [CROSS_SECTION_COMBO] });
    // Unrestricted: cross-section combo seats 6
    expect(listSlots(crossOnlySnap, DAY, 6, "online", NOW)[0]?.available).toBe(true);
    // Restricted to sec-patio: cross-section combo does NOT count -> no_table
    const patioSlots = listSlots(crossOnlySnap, DAY, 6, "online", NOW, "sec-patio");
    expect(patioSlots[0]?.available).toBe(false);
    expect(patioSlots[0]?.reason).toBe("no_table");

    // All-in-section combo seats 6 when sec-patio is requested
    const patioComboSnap = makeSnapshot({ combinations: [PATIO_COMBO] });
    const patioComboSlots = listSlots(patioComboSnap, DAY, 6, "online", NOW, "sec-patio");
    expect(patioComboSlots[0]?.available).toBe(true);
    expect(patioComboSlots[0]?.bestCombination?.combinationId).toBe("combo-patio");
  });

  it("rejects a named table or combination outside the requested section", () => {
    const snap = makeSnapshot({ combinations: [CROSS_SECTION_COMBO] });

    const wrongTableJudge = judge(
      snap,
      {
        start: SLOT_1800,
        partySize: 2,
        channel: "online",
        tableId: "main-1",
        sectionId: "sec-patio",
      },
      NOW
    );
    expect(wrongTableJudge).toEqual({ kind: "hard", reason: "table_unavailable" });

    const wrongTablePipe = runPipeline(
      snap,
      {
        start: SLOT_1800,
        partySize: 2,
        channel: "online",
        tableId: "main-1",
        sectionId: "sec-patio",
      },
      NOW
    );
    expect(wrongTablePipe.outcome).toBe("unavailable");
    expect(wrongTablePipe.code).toBe("no_table");
    expect(wrongTablePipe.steps.find((s) => s.gate === "capacity")?.facts).toMatchObject({
      tableIssue: "table_unavailable",
      sectionId: "sec-patio",
    });

    const wrongComboPipe = runPipeline(
      snap,
      {
        start: SLOT_1800,
        partySize: 6,
        channel: "online",
        combinationId: "combo-cross",
        sectionId: "sec-patio",
      },
      NOW
    );
    expect(wrongComboPipe.outcome).toBe("unavailable");
    expect(wrongComboPipe.code).toBe("no_table");
    expect(wrongComboPipe.steps.find((s) => s.gate === "capacity")?.facts).toMatchObject({
      tableIssue: "table_unavailable",
      sectionId: "sec-patio",
    });
  });

  it("gives no_table with sectionId when the requested section is closed", () => {
    const dateRules = expandSectionRules(
      [
        {
          id: "dr-patio-closed",
          kind: "closure",
          targetKind: "tables",
          sectionId: "sec-patio",
          tableIds: [],
          startsOn: DAY,
          endsOn: DAY,
        },
      ],
      new Map([["sec-patio", ["patio-1", "patio-2"]]])
    );
    const snap = makeSnapshot({
      config: { ...makeSnapshot().config, dateRules },
    });

    // Main is still open
    expect(listSlots(snap, DAY, 2, "online", NOW, "sec-main")[0]?.available).toBe(true);
    // Patio is closed -> no_table
    const patioSlots = listSlots(snap, DAY, 2, "online", NOW, "sec-patio");
    expect(patioSlots[0]?.available).toBe(false);
    expect(patioSlots[0]?.reason).toBe("no_table");

    const pipe = runPipeline(
      snap,
      { start: SLOT_1800, partySize: 2, channel: "online", sectionId: "sec-patio" },
      NOW
    );
    expect(pipe.outcome).toBe("unavailable");
    expect(pipe.code).toBe("no_table");
    expect(pipe.steps.find((s) => s.gate === "capacity")?.facts.sectionId).toBe("sec-patio");
  });

  it("maintains shadow equality across judge, listSlots, and traceDay with sectionId", () => {
    const snap = makeSnapshot({
      combinations: [PATIO_COMBO, CROSS_SECTION_COMBO],
      reservations: [
        {
          id: "r1",
          tableId: "patio-1",
          startTime: SLOT_1800,
          endTime: new Date(`${DAY}T20:00:00.000Z`),
          partySize: 2,
        },
      ],
    });
    const mismatches: string[] = [];

    for (const sectionId of [undefined, "sec-patio", "sec-main", "sec-unknown"]) {
      for (const partySize of [2, 6]) {
        shadowListSlots(
          snap,
          DAY,
          partySize,
          "online",
          NOW,
          (m) => mismatches.push(`list:${sectionId ?? "any"}:${partySize}:${m.reason}`),
          undefined,
          undefined,
          sectionId
        );
        shadowTraceDay(snap, DAY, { partySize, now: NOW, channel: "online", sectionId }, (m) =>
          mismatches.push(`trace:${sectionId ?? "any"}:${partySize}:${m.reason}`)
        );
        shadowJudge(snap, { start: SLOT_1800, partySize, channel: "online", sectionId }, NOW, (m) =>
          mismatches.push(`judge:${sectionId ?? "any"}:${partySize}:${m.reason}`)
        );
      }
    }

    expect(mismatches).toEqual([]);

    // traceDay with sectionId reports no_suitable_table when section has no fitting table
    const trace = traceDay(snap, DAY, {
      partySize: 6,
      now: NOW,
      channel: "online",
      sectionId: "sec-main",
    });
    expect(trace.times[0]?.outcome).toBe("removed");
    expect(trace.times[0]?.reason).toMatchObject({ code: "no_suitable_table" });
  });

  it("omits sectionId from Gate 8 facts when no section is requested", () => {
    const snap = makeSnapshot({ tables: [] });
    const pipe = runPipeline(snap, { start: SLOT_1800, partySize: 2, channel: "online" }, NOW);
    expect(pipe.code).toBe("no_table");
    const gate8 = pipe.steps.find((s) => s.gate === "capacity");
    expect(gate8?.facts).toEqual({ tableIssue: "conflict" });
    expect("sectionId" in (gate8?.facts ?? {})).toBe(false);
  });
});
