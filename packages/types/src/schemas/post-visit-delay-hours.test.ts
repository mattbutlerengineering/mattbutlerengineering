import { describe, expect, it } from "vitest";
import {
  POST_VISIT_DELAY_HOURS_DEFAULT,
  POST_VISIT_DELAY_HOURS_MAX,
  POST_VISIT_DELAY_HOURS_MIN,
  PostVisitDelayHoursSchema,
} from "./venue.js";
import { CreateVenueBodySchema, UpdateVenueBodySchema } from "./reservation-requests.js";

describe("PostVisitDelayHoursSchema", () => {
  it("exports the expected default and bounds (default 3, bounded 1..48)", () => {
    expect(POST_VISIT_DELAY_HOURS_MIN).toBe(1);
    expect(POST_VISIT_DELAY_HOURS_DEFAULT).toBe(3);
    expect(POST_VISIT_DELAY_HOURS_MAX).toBe(48);
  });

  it("accepts integer values within 1..48 inclusive", () => {
    for (const valid of [
      POST_VISIT_DELAY_HOURS_MIN,
      POST_VISIT_DELAY_HOURS_DEFAULT,
      12,
      24,
      POST_VISIT_DELAY_HOURS_MAX,
    ]) {
      expect(PostVisitDelayHoursSchema.parse(valid)).toBe(valid);
    }
  });

  it("rejects out-of-range, non-integer, and non-numeric values", () => {
    for (const bad of [0, -1, 49, 100, 3.5, "3", null, undefined]) {
      expect(PostVisitDelayHoursSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("validates postVisitDelayHours on create and update venue settings bodies", () => {
    expect(
      CreateVenueBodySchema.safeParse({
        name: "Oak",
        slug: "oak",
        ianaTimezone: "America/Los_Angeles",
        settings: { postVisitDelayHours: 6 },
      }).success
    ).toBe(true);

    expect(
      CreateVenueBodySchema.safeParse({
        name: "Oak",
        slug: "oak",
        ianaTimezone: "America/Los_Angeles",
        settings: { postVisitDelayHours: 0 },
      }).success
    ).toBe(false);

    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { postVisitDelayHours: 48 },
      }).success
    ).toBe(true);

    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { postVisitDelayHours: 49 },
      }).success
    ).toBe(false);

    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { postVisitDelayHours: null },
      }).success
    ).toBe(true);
  });
});
