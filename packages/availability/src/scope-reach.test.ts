import { describe, expect, it } from "vitest";
import { coversDate, SCOPE_HORIZON_DAYS } from "./scope-reach.js";

describe("coversDate (V2 exceptions & blocks)", () => {
  it("exposes SCOPE_HORIZON_DAYS = 366", () => {
    expect(SCOPE_HORIZON_DAYS).toBe(366);
  });

  it("matches DateException ranges and respects deletedAt", () => {
    const exc = {
      startsOn: "2026-12-20",
      endsOn: "2026-12-25",
      source: "manual" as const,
      deletedAt: null,
      expiresAt: null,
    };
    expect(coversDate(exc, "2026-12-22")).toBe(true);
    expect(coversDate(exc, "2026-12-26")).toBe(false);
    expect(coversDate({ ...exc, deletedAt: "2026-12-01T00:00:00Z" }, "2026-12-22")).toBe(false);
  });

  it("matches AvailabilityBlock repeatWeekdays and excludedDates", () => {
    const block = {
      startsOn: "2026-12-01",
      endsOn: null,
      repeatWeekdays: [1], // Monday
      excludedDates: ["2026-12-14"],
      source: "manual" as const,
      deletedAt: null,
      expiresAt: null,
    };
    expect(coversDate(block, "2026-12-07")).toBe(true); // Monday
    expect(coversDate(block, "2026-12-08")).toBe(false); // Tuesday
    expect(coversDate(block, "2026-12-14")).toBe(false); // Excluded Monday
  });
});
