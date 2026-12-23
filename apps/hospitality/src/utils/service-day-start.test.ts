import { describe, it, expect } from "vitest";
import type { AvailabilityConfigV2, DateException } from "@mbe/types";
import { DINNER_CONFIG, DINNER_TZ } from "./dinner-config.fixture.js";
import { serviceDayCalendarDate } from "./service-day-start.js";

const WHOLE_DAY_CLOSURE: DateException = {
  id: "r-close",
  kind: "closed",
  startsOn: "2026-05-10",
  endsOn: "2026-05-10",
  source: "manual",
};

describe("serviceDayCalendarDate", () => {
  it("keeps an evening time on the service day", () => {
    expect(serviceDayCalendarDate(DINNER_CONFIG, DINNER_TZ, "2026-05-10", "19:00")).toBe(
      "2026-05-10"
    );
  });

  it("moves an after-midnight time of a past-midnight service to the next date", () => {
    expect(serviceDayCalendarDate(DINNER_CONFIG, DINNER_TZ, "2026-05-10", "00:30")).toBe(
      "2026-05-11"
    );
  });

  it("stays on the service day when no config has loaded", () => {
    expect(serviceDayCalendarDate(null, DINNER_TZ, "2026-05-10", "00:30")).toBe("2026-05-10");
  });

  it("classifies from the planned day, so a closed day still places 00:30 on the next date", () => {
    const closed: AvailabilityConfigV2 = {
      ...DINNER_CONFIG,
      dateExceptions: [WHOLE_DAY_CLOSURE],
    };
    expect(serviceDayCalendarDate(closed, DINNER_TZ, "2026-05-10", "00:30")).toBe("2026-05-11");
  });

  it("keeps the exact closing minute on the service day by default (a new seating can't start there)", () => {
    expect(serviceDayCalendarDate(DINNER_CONFIG, DINNER_TZ, "2026-05-10", "02:00")).toBe(
      "2026-05-10"
    );
  });

  it("moves the exact closing minute to the next date with inclusiveClose (an end may land there)", () => {
    expect(
      serviceDayCalendarDate(DINNER_CONFIG, DINNER_TZ, "2026-05-10", "02:00", {
        inclusiveClose: true,
      })
    ).toBe("2026-05-11");
  });
});
