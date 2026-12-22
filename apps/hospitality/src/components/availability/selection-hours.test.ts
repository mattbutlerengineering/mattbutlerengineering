import { describe, expect, it } from "vitest";
import { resolveDayV2 } from "@mbe/availability";
import type { DateException } from "@mbe/types";
import { pickHoursSource } from "./selection-hours.js";
import { fixtureConfigV2, TEST_TZ } from "./test-fixture-v2.js";

const FRIDAY = "2026-10-30";
const MONDAY = "2026-11-02";
const NEXT_FRIDAY = "2026-11-06";

const EARLY_DINNER: DateException = {
  id: "ex-early",
  kind: "different_hours",
  startsOn: FRIDAY,
  endsOn: FRIDAY,
  source: "manual",
  services: {
    version: 1,
    services: [
      {
        venueServiceId: "vs-lunch",
        opensAt: 690,
        lastSeatingAt: 840,
        closesAt: 900,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      },
      {
        venueServiceId: "vs-dinner",
        opensAt: 1020,
        lastSeatingAt: 1200,
        closesAt: 1260,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      },
    ],
  },
};

function resolver(dateExceptions: readonly DateException[] = []) {
  const config = fixtureConfigV2({ weekdays: [5], dateExceptions });
  return (date: string) => resolveDayV2({ timezone: TEST_TZ, config }, date);
}

describe("pickHoursSource", () => {
  it("takes the first date that has a service, not a closed first date", () => {
    expect(pickHoursSource([MONDAY, FRIDAY], resolver())).toEqual({
      date: FRIDAY,
      differs: true,
    });
  });

  it("falls back to the first date when none is open", () => {
    expect(pickHoursSource([MONDAY, "2026-11-03"], resolver())).toEqual({
      date: MONDAY,
      differs: false,
    });
  });

  it("reports differing closing times between two open dates", () => {
    expect(pickHoursSource([FRIDAY, NEXT_FRIDAY], resolver([EARLY_DINNER]))).toEqual({
      date: FRIDAY,
      differs: true,
    });
  });

  it("reports no difference when every date has the same hours", () => {
    expect(pickHoursSource([FRIDAY, NEXT_FRIDAY], resolver())).toEqual({
      date: FRIDAY,
      differs: false,
    });
  });

  it("has no source for an empty pick", () => {
    expect(pickHoursSource([], resolver())).toEqual({ date: null, differs: false });
  });
});
