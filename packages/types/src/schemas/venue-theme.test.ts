import { describe, expect, it } from "vitest";
import { VENUE_THEME_FONTS, VenueThemeSchema, toPublicVenueTheme } from "./venue.js";

describe("VenueThemeSchema", () => {
  const base = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" } as const;

  it("accepts the required fields and optional surfaces/text", () => {
    expect(VenueThemeSchema.safeParse(base).success).toBe(true);
    expect(
      VenueThemeSchema.safeParse({
        ...base,
        surface: "#fff",
        surfaceElevated: "#f5f5f5",
        textPrimary: "#111111",
        source: "extracted",
      }).success
    ).toBe(true);
  });

  it("rejects non-hex colours", () => {
    expect(VenueThemeSchema.safeParse({ ...base, accent: "red" }).success).toBe(false);
    expect(VenueThemeSchema.safeParse({ ...base, accentHover: "rgb(0,0,0)" }).success).toBe(false);
    expect(VenueThemeSchema.safeParse({ ...base, surface: "#12345" }).success).toBe(false);
  });

  it("rejects an unknown source", () => {
    expect(VenueThemeSchema.safeParse({ ...base, source: "guess" }).success).toBe(false);
  });
});

describe("VenueThemeSchema font and logo", () => {
  const base = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" } as const;
  const font = VENUE_THEME_FONTS[0];

  it("round-trips an allow-listed font and an https logo", () => {
    const theme = { ...base, fontFamily: font, logoUrl: "https://cdn.example.com/logo.png" };
    expect(VenueThemeSchema.parse(theme)).toEqual(theme);
  });

  it("still parses a theme saved before font and logo existed", () => {
    expect(VenueThemeSchema.parse(base)).toEqual(base);
  });

  it("rejects a font outside the allow-list, including a different casing", () => {
    expect(VenueThemeSchema.safeParse({ ...base, fontFamily: "Comic Sans MS" }).success).toBe(
      false
    );
    expect(VenueThemeSchema.safeParse({ ...base, fontFamily: font.toUpperCase() }).success).toBe(
      false
    );
  });

  it("rejects a non-https or script logo URL", () => {
    for (const logoUrl of ["http://x.com/l.png", "javascript:alert(1)", "https://", "data:x"]) {
      expect(VenueThemeSchema.safeParse({ ...base, logoUrl }).success).toBe(false);
    }
  });
});

describe("toPublicVenueTheme", () => {
  const theme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" } as const;

  it("returns a valid stored theme", () => {
    expect(toPublicVenueTheme(theme)).toEqual(theme);
  });

  it("strips keys the schema does not declare", () => {
    expect(toPublicVenueTheme({ ...theme, internalNote: "staff only" })).toEqual(theme);
  });

  it("fails closed to undefined on absent, non-object or invalid input", () => {
    expect(toPublicVenueTheme(undefined)).toBeUndefined();
    expect(toPublicVenueTheme(null)).toBeUndefined();
    expect(toPublicVenueTheme("not an object")).toBeUndefined();
    expect(toPublicVenueTheme({ ...theme, accent: "red" })).toBeUndefined();
  });
});
