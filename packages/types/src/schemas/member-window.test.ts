import { describe, it, expect } from "vitest";
import { effectiveMemberLeadDays } from "./venue.js";
import { UpdateVenueBodySchema } from "./reservation-requests.js";

describe("effectiveMemberLeadDays", () => {
  it("is the configured lead when the venue limits how far ahead guests book", () => {
    expect(effectiveMemberLeadDays({ maxAdvanceBooking: 30, memberLeadDays: 7 })).toBe(7);
  });

  it("is 0 when unset, or when the venue has no booking limit to extend", () => {
    expect(effectiveMemberLeadDays({ maxAdvanceBooking: 30 })).toBe(0);
    expect(effectiveMemberLeadDays({ memberLeadDays: 7 })).toBe(0);
    expect(effectiveMemberLeadDays(null)).toBe(0);
  });
});

describe("venue update body: Regulars Club window", () => {
  it.each(["settings", "settingsPatch"])("accepts valid values in %s", (key) => {
    const body = { [key]: { memberLeadDays: 0, memberWeeklyBookingCap: 1 } };
    expect(UpdateVenueBodySchema.safeParse(body).success).toBe(true);
  });

  it.each([
    { memberLeadDays: -1 },
    { memberLeadDays: 1.5 },
    { memberLeadDays: 366 },
    { memberLeadDays: "7" },
    { memberWeeklyBookingCap: 0 },
    { memberWeeklyBookingCap: 51 },
  ])("refuses %o", (settingsPatch) => {
    expect(UpdateVenueBodySchema.safeParse({ settingsPatch }).success).toBe(false);
  });

  it("lets settingsPatch clear either key with null", () => {
    const settingsPatch = { memberLeadDays: null, memberWeeklyBookingCap: null };
    expect(UpdateVenueBodySchema.safeParse({ settingsPatch }).success).toBe(true);
  });
});
