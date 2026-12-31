import { describe, expect, it } from "vitest";
import { hubActions } from "./hub-actions.js";
import { rowsOf, seasonal, venue } from "./hub-rows-test-helpers.js";

const kinds = (actions: ReturnType<typeof hubActions>) => actions.map((a) => a?.kind ?? null);

describe("hubActions", () => {
  it("gives a Manager one action per row: Edit, and View on closures", () => {
    const rows = rowsOf(venue([], [], seasonal("summer", "Summer hours")));
    expect(kinds(hubActions(rows, true))).toEqual(["edit", "edit", "edit", "view", "edit"]);
  });

  it("reads Add on seasonal hours when none exist, and goes to the new-hours editor", () => {
    const [, seasonalAction] = hubActions(rowsOf(venue()), true);
    expect(seasonalAction).toEqual({
      kind: "add",
      to: "/availability/seasonal/new",
    });
  });

  it("gives a Host only View, on date exceptions and on closures", () => {
    expect(kinds(hubActions(rowsOf(venue()), false))).toEqual([null, null, "view", "view", null]);
  });

  it("sends every action to a view that is mounted today", () => {
    const rows = rowsOf(venue([], [], seasonal("summer", "Summer hours")));
    expect(hubActions(rows, true).map((a) => a?.to)).toEqual([
      "/availability/hours",
      "/availability/seasonal",
      "/availability/special-dates",
      "/availability/closures",
      "/availability/booking-rules",
    ]);
  });
});
