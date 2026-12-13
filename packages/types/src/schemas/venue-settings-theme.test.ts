import { describe, expect, it } from "vitest";
import { CreateVenueBodySchema, UpdateVenueBodySchema } from "./reservation-requests.js";

const base = {
  name: "Passage",
  slug: "passage",
  ianaTimezone: "America/Los_Angeles",
};
const validTheme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" } as const;

describe("venue body settings.theme (#11859)", () => {
  it("accepts a valid theme on create and update", () => {
    expect(
      CreateVenueBodySchema.safeParse({ ...base, settings: { theme: validTheme } }).success
    ).toBe(true);
    expect(UpdateVenueBodySchema.safeParse({ settings: { theme: validTheme } }).success).toBe(true);
  });

  it("rejects a non-hex accent on create and update", () => {
    const theme = { ...validTheme, accent: "red" };
    expect(CreateVenueBodySchema.safeParse({ ...base, settings: { theme } }).success).toBe(false);
    expect(UpdateVenueBodySchema.safeParse({ settings: { theme } }).success).toBe(false);
  });

  it("still lets other settings keys through", () => {
    const parsed = CreateVenueBodySchema.safeParse({ ...base, settings: { anything: 1 } });
    expect(parsed.success && parsed.data.settings).toEqual({ anything: 1 });
  });
});
