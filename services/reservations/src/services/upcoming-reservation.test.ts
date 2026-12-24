import { describe, it, expect } from "vitest";
import { upcomingReservationWhere } from "./upcoming-reservation.js";

const NOW = new Date("2026-05-01T19:00:00Z");

interface Row {
  tableId: string;
  combinationTableIds?: string[];
  status: string;
  endTime: Date;
}

/** Evaluates the clauses the rule uses, the way Postgres would. */
function matches(row: Row): boolean {
  const where = upcomingReservationWhere(["t1"], NOW) as {
    OR: [
      { tableId: { in: string[] } },
      { combination: { members: { some: { tableId: { in: string[] } } } } },
    ];
    status: { notIn: string[] };
    endTime: { gt: Date };
  };
  const [byTable, byCombo] = where.OR;
  const comboIds = byCombo.combination.members.some.tableId.in;
  const tableMatches =
    byTable.tableId.in.includes(row.tableId) ||
    Boolean(row.combinationTableIds?.some((id) => comboIds.includes(id)));
  return tableMatches && !where.status.notIn.includes(row.status) && row.endTime > where.endTime.gt;
}

const later = new Date("2026-05-01T20:00:00Z");
const earlier = new Date("2026-05-01T18:00:00Z");

describe("upcomingReservationWhere", () => {
  // There is no SEATED status: a seated party is a CONFIRMED booking that has started.
  it("counts a seated booking still in progress", () => {
    expect(matches({ tableId: "t1", status: "CONFIRMED", endTime: later })).toBe(true);
  });

  it.each(["CANCELLED", "NO_SHOW", "COMPLETED"])("ignores a %s booking", (status) => {
    expect(matches({ tableId: "t1", status, endTime: later })).toBe(false);
  });

  it("ignores a booking that has already ended", () => {
    expect(matches({ tableId: "t1", status: "CONFIRMED", endTime: earlier })).toBe(false);
  });

  it("only looks at the named tables", () => {
    expect(matches({ tableId: "t2", status: "CONFIRMED", endTime: later })).toBe(false);
  });

  it("matches a table occupied as a secondary member of a table combination", () => {
    expect(
      matches({
        tableId: "t2",
        combinationTableIds: ["t2", "t1"],
        status: "CONFIRMED",
        endTime: later,
      })
    ).toBe(true);
  });
});
