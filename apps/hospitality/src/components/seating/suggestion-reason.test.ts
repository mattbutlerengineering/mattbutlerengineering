import { describe, it, expect } from "vitest";
import type { Reservation } from "@mbe/types";
import { suggestTables } from "@mbe/availability";
import { defaultT } from "../../i18n/default-t.js";
import { formatSuggestionReason, toSuggestBookings } from "./suggestion-reason.js";

describe("toSuggestBookings", () => {
  it("counts every table of a joined booking as taken (#14289)", () => {
    const joined = {
      id: "r1",
      tableId: "t4",
      combinedTableIds: ["t4", "t5"],
      startTime: "2026-12-15T17:30:00Z",
      endTime: "2026-12-15T19:30:00Z",
      partySize: 8,
      status: "CONFIRMED",
    } as Reservation;
    const table = { capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, status: "AVAILABLE" };
    const suggested = suggestTables({
      tables: [
        { ...table, id: "t5" },
        { ...table, id: "t6" },
      ] as Parameters<typeof suggestTables>[0]["tables"],
      bookings: toSuggestBookings([joined]),
      partySize: 4,
      at: new Date("2026-12-15T18:00:00Z"),
    });
    expect(suggested.map((s) => s.tableId)).toEqual(["t6"]);
  });
});

describe("formatSuggestionReason", () => {
  it("says a squeezed table is over capacity instead of showing negative spare seats", () => {
    const [suggestion] = suggestTables({
      tables: [
        {
          id: "t4",
          capacity: 4,
          minCovers: 1,
          maxCovers: 6,
          isActive: true,
          status: "AVAILABLE",
        },
      ],
      partySize: 6,
      at: new Date("2026-12-15T18:00:00Z"),
    });

    expect(formatSuggestionReason(defaultT, suggestion!)).toBe("Over capacity by 2 guests");
  });
});
