import { describe, expect, it } from "vitest";
import { DINNER_CONFIG, DINNER_TZ } from "./dinner-config.fixture.js";
import { currentServiceDate } from "./current-service-date.js";

// The rule itself is pinned in packages/availability; this checks the adapter wiring.
describe("currentServiceDate", () => {
  it("hands the config and venue zone to the engine", () => {
    // Fri 2026-10-23 00:30 PDT is still Thursday's service
    expect(currentServiceDate(DINNER_CONFIG, DINNER_TZ, new Date("2026-10-23T07:30:00Z"))).toBe(
      "2026-10-22"
    );
  });
});
