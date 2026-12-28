import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { DEMO_WEEK_CONFIG } from "../../utils/demo-week.fixture.js";
import { RegularWeekLine } from "./RegularWeekLine.js";

/** Dinner from 5 PM on Wednesdays and 4 PM on Fridays, from December 1. */
const CHANGED: AvailabilityConfigV2 = {
  ...DEMO_WEEK_CONFIG,
  weeklySchedules: [
    ...DEMO_WEEK_CONFIG.weeklySchedules,
    { id: "next", name: "Next", isDefault: false },
  ],
  weeklyScheduleServices: [
    ...DEMO_WEEK_CONFIG.weeklyScheduleServices,
    ...[
      [3, 1020],
      [5, 960],
    ].map(([weekday, opensAt]) => ({
      id: `next-${weekday}`,
      weeklyScheduleId: "next",
      venueServiceId: "demo-dinner",
      weekday: weekday!,
      opensAt: opensAt!,
      lastSeatingAt: 1260,
      closesAt: 1380,
      seating: { version: 1 as const, interval: 15 },
      bookingTypes: ["online", "phone"] as ("online" | "phone")[],
    })),
  ],
  dateExceptions: [
    {
      id: "ex-next",
      kind: "use_schedule",
      startsOn: "2026-12-01",
      endsOn: null,
      scheduleId: "next",
      source: "manual",
    },
  ],
};

describe("RegularWeekLine", () => {
  it("lists the week in force in Details, not the default one (#14491)", async () => {
    render(
      <RegularWeekLine
        config={CHANGED}
        timeZone="America/New_York"
        now={new Date("2026-12-09T17:00:00Z")}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: "Details" }));

    const rows = within(screen.getByRole("list", { name: "Regular hours" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(rows).toEqual([
      "MondayClosed",
      "TuesdayClosed",
      "WednesdayDinner 5:00 PM – 9:00 PM",
      "ThursdayClosed",
      "FridayDinner 4:00 PM – 9:00 PM",
      "SaturdayClosed",
      "SundayClosed",
    ]);
  });
});
