import { describe, expect, it } from "vitest";
import {
  VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT,
  VENUE_GROUP_OVERFLOW_WINDOW_MAX,
  VENUE_GROUP_OVERFLOW_WINDOW_MIN,
  VenueGroupSettingsSchema,
  VenueGroupSettingsWriteSchema,
} from "./venue.js";
import { CreateVenueGroupBodySchema, UpdateVenueGroupBodySchema } from "./reservation-requests.js";

describe("VenueGroupSettingsSchema", () => {
  it("applies defaults for an empty object", () => {
    expect(VenueGroupSettingsSchema.parse({})).toEqual({
      crossVenueOverflowEnabled: false,
      overflowWindowMinutes: VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT,
      crossVenueRecognitionEnabled: false,
    });
  });

  it("accepts valid explicit values within bounds", () => {
    expect(
      VenueGroupSettingsSchema.parse({
        crossVenueOverflowEnabled: true,
        overflowWindowMinutes: 60,
        crossVenueRecognitionEnabled: true,
      })
    ).toEqual({
      crossVenueOverflowEnabled: true,
      overflowWindowMinutes: 60,
      crossVenueRecognitionEnabled: true,
    });

    expect(
      VenueGroupSettingsSchema.parse({ overflowWindowMinutes: VENUE_GROUP_OVERFLOW_WINDOW_MIN })
        .overflowWindowMinutes
    ).toBe(VENUE_GROUP_OVERFLOW_WINDOW_MIN);
    expect(
      VenueGroupSettingsSchema.parse({ overflowWindowMinutes: VENUE_GROUP_OVERFLOW_WINDOW_MAX })
        .overflowWindowMinutes
    ).toBe(VENUE_GROUP_OVERFLOW_WINDOW_MAX);
  });

  it("rejects negative, zero, below-min, above-max, and non-integer overflowWindowMinutes", () => {
    for (const bad of [
      -10,
      0,
      VENUE_GROUP_OVERFLOW_WINDOW_MIN - 1,
      VENUE_GROUP_OVERFLOW_WINDOW_MAX + 1,
      45.5,
    ]) {
      expect(VenueGroupSettingsSchema.safeParse({ overflowWindowMinutes: bad }).success).toBe(
        false
      );
    }
  });

  it("rejects non-boolean flags", () => {
    expect(VenueGroupSettingsSchema.safeParse({ crossVenueOverflowEnabled: "true" }).success).toBe(
      false
    );
    expect(VenueGroupSettingsSchema.safeParse({ crossVenueRecognitionEnabled: 1 }).success).toBe(
      false
    );
  });
});

describe("VenueGroupSettingsWriteSchema and body schemas", () => {
  it("preserves legacy free-form sibling keys and omits defaults on partial writes", () => {
    const parsed = VenueGroupSettingsWriteSchema.parse({
      brand: { colors: ["#111", "#222"], loyalty: true },
      seats: 40,
      note: null,
      crossVenueOverflowEnabled: true,
    });
    expect(parsed).toEqual({
      brand: { colors: ["#111", "#222"], loyalty: true },
      seats: 40,
      note: null,
      crossVenueOverflowEnabled: true,
    });
    expect(parsed).not.toHaveProperty("overflowWindowMinutes");
    expect(parsed).not.toHaveProperty("crossVenueRecognitionEnabled");
  });

  it("rejects invalid overflowWindowMinutes on create and update bodies", () => {
    expect(
      CreateVenueGroupBodySchema.safeParse({
        name: "Downtown Group",
        slug: "downtown-group",
        settings: { overflowWindowMinutes: -5 },
      }).success
    ).toBe(false);

    expect(
      UpdateVenueGroupBodySchema.safeParse({
        settings: { overflowWindowMinutes: 999 },
      }).success
    ).toBe(false);
  });
});
