import { describe, expect, it } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import { WALK_REASON_CODES } from "@mbe/types";
import {
  factLines,
  openingStepIndex,
  steppedIndex,
  walkDestination,
  walkDestinationPath,
  walkSummaryText,
} from "./walk-gates.js";
import { AVAILABLE_WALK, BLOCKED_WALK, PACING_WALK, walkSteps } from "./walk-test-fixtures.js";

const format = {
  formatLocalTime: (hhmm: string) => `at ${hhmm}`,
  formatInstant: (value: string | number | Date) => `instant ${String(value)}`,
  formatCalendarDate: (date: string) => `date ${date}`,
} as never;

describe("openingStepIndex", () => {
  it("opens on the gate that stopped the request", () => {
    expect(openingStepIndex(BLOCKED_WALK)).toBe(5);
  });

  it("opens on the gate that raised a soft limit", () => {
    expect(openingStepIndex(PACING_WALK)).toBe(7);
  });

  it("opens on the last gate when the request is bookable", () => {
    expect(openingStepIndex(AVAILABLE_WALK)).toBe(7);
  });
});

describe("steppedIndex", () => {
  it.each([
    ["ArrowRight", 2, 3],
    ["ArrowDown", 2, 3],
    ["ArrowLeft", 2, 1],
    ["ArrowUp", 2, 1],
    ["Home", 5, 0],
    ["End", 2, 7],
  ])("%s from step %i goes to %i", (key, from, to) => {
    expect(steppedIndex(key, from, 8)).toBe(to);
  });

  it("stops at both ends instead of wrapping", () => {
    expect(steppedIndex("ArrowLeft", 0, 8)).toBe(0);
    expect(steppedIndex("ArrowRight", 7, 8)).toBe(7);
  });

  it("ignores every other key", () => {
    expect(steppedIndex("Tab", 2, 8)).toBeNull();
    expect(steppedIndex("a", 2, 8)).toBeNull();
  });
});

describe("panel content per code", () => {
  const catalog = defaultT;

  it("has a sentence for every reason code", () => {
    for (const code of WALK_REASON_CODES) {
      expect(catalog(`availabilityWalk.code.${code}`)).not.toBe(`availabilityWalk.code.${code}`);
    }
  });

  it("lists what a blocking closure checked, as venue-clock text", () => {
    const step = BLOCKED_WALK.steps[5]!;
    expect(factLines(step, catalog, format).map((l) => [l.label, l.value])).toEqual([
      ["Closure applies to", "Tables"],
      ["Closed from", "at 18:00"],
      ["Closed until", "at 20:00"],
    ]);
  });

  it("lists the pacing numbers a soft limit stopped on", () => {
    const step = PACING_WALK.steps[7]!;
    expect(factLines(step, catalog, format).map((l) => [l.label, l.value])).toEqual([
      ["Party size", "2"],
      ["Pacing limit set on", "The venue"],
      ["Covers allowed", "3"],
      ["Covers already booked", "3"],
      ["Pacing window in minutes", "15"],
    ]);
  });

  it("never lists an identifier, and shows a null setting as None", () => {
    const step = walkSteps({
      service_filter: {
        facts: { venueServiceId: "svc-1", serviceName: "Dinner", maxPartySize: null },
      },
    })[3]!;
    expect(factLines(step, catalog, format).map((l) => [l.label, l.value])).toEqual([
      ["Service", "Dinner"],
      ["Largest party", "None"],
    ]);
  });

  it("shows a service's smallest party, and links to its hours when the party is under it (#14746)", () => {
    const step = (partySize: number) =>
      walkSteps({
        service_filter: {
          status: "soft",
          code: "party_size",
          facts: { serviceName: "Dinner", partySize, maxPartySize: 12, minPartySize: 6 },
        },
      })[3]!;
    expect(factLines(step(2), catalog, format).map((line) => [line.label, line.value])).toEqual([
      ["Service", "Dinner"],
      ["Party size", "2"],
      ["Smallest party", "6"],
      ["Largest party", "12"],
    ]);
    expect(walkDestination(step(2))).toBe("regularHours");
    expect(walkDestination(step(14))).toBe("bookingRules");
  });

  it("says each outcome in one sentence naming the gate and the reason", () => {
    expect(walkSummaryText(BLOCKED_WALK, "7:00 PM", catalog)).toBe(
      "7:00 PM for a party of 2 is not bookable. It stopped at Blocks: a closure covers this time."
    );
    expect(walkSummaryText(PACING_WALK, "7:00 PM", catalog)).toBe(
      "7:00 PM for a party of 2 needs a staff override. It reached a limit at Capacity: pacing would be exceeded."
    );
    expect(walkSummaryText(AVAILABLE_WALK, "7:00 PM", catalog)).toBe(
      "7:00 PM for a party of 2 is bookable. It passed every gate."
    );
  });
});

describe("the setting behind a gate", () => {
  it("links a closure to Closures and pacing to Booking rules", () => {
    expect(walkDestination(BLOCKED_WALK.steps[5]!)).toBe("closures");
    expect(walkDestination(PACING_WALK.steps[7]!)).toBe("bookingRules");
  });

  it("links a table shortage to the floor plan and a day with no service to the hours", () => {
    expect(walkDestination(walkSteps({ capacity: { code: "no_table" } })[7]!)).toBe("floorPlan");
    expect(
      walkDestination(walkSteps({ resolve_day: { status: "stop", code: "closed" } })[2]!)
    ).toBe("regularHours");
  });

  it("links a whole-day closure to Closures", () => {
    const step = walkSteps({
      resolve_day: { status: "stop", code: "closed", facts: { ruleId: "r1" } },
    })[2]!;
    expect(walkDestination(step)).toBe("closures");
  });

  it("names no screen for the guest rules, which nothing edits yet", () => {
    expect(walkDestination(walkSteps({ guest_access: { code: "guest_cap" } })[6]!)).toBeNull();
  });

  it("routes Regular hours and date exceptions to the ADR-041 destinations", () => {
    const step = BLOCKED_WALK.steps[3]!;
    expect(walkDestinationPath("regularHours", BLOCKED_WALK, step)).toBe("/availability/schedules");
    expect(walkDestinationPath("closures", BLOCKED_WALK, step)).toBe("/availability/blocks");
    expect(walkDestinationPath("calendar", BLOCKED_WALK, step)).toBe("/availability/exceptions");
  });
});
