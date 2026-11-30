import { describe, expect, it } from "vitest";
import {
  assertIdentityScopeParity,
  assertSurfaceScopeParity,
  type TokenGroup,
} from "./color-tokens.js";

const token = (value: string) => ({ $value: value, $type: "color" });

function scopes(darkTinted: Record<string, ReturnType<typeof token>>): TokenGroup {
  return {
    "surface-scope": {
      tinted: {
        light: { surface: token("#e9dfcf"), "focus-ring": token("#8f6a14") },
        dark: darkTinted,
      },
    },
  };
}

describe("assertSurfaceScopeParity", () => {
  it("accepts a scope whose light and dark keys match", () => {
    expect(() =>
      assertSurfaceScopeParity(
        scopes({ surface: token("#3b3022"), "focus-ring": token("#d4a23a") })
      )
    ).not.toThrow();
  });

  it("rejects a scope missing a dark key", () => {
    expect(() => assertSurfaceScopeParity(scopes({ surface: token("#3b3022") }))).toThrow(
      /tinted.*Missing in dark: focus-ring/
    );
  });

  it("rejects scopes that declare different keys from each other", () => {
    const file: TokenGroup = {
      "surface-scope": {
        tinted: {
          light: { surface: token("#e9dfcf"), border: token("#7a746c") },
          dark: { surface: token("#3b3022"), border: token("#ffffff") },
        },
        velvet: {
          light: { surface: token("#4a3a5c") },
          dark: { surface: token("#3b2f4a") },
        },
      },
    };
    expect(() => assertSurfaceScopeParity(file)).toThrow(/velvet/);
  });

  it("accepts a scope whose dark group is empty: it keeps the dark theme's values", () => {
    expect(() => assertSurfaceScopeParity(scopes({}))).not.toThrow();
  });

  it("accepts an error key on one scope without the others declaring it", () => {
    const file: TokenGroup = {
      "surface-scope": {
        tinted: {
          light: { surface: token("#e9dfcf") },
          dark: {},
        },
        velvet: {
          light: { surface: token("#4a3a5c"), error: token("#ff9a8a") },
          dark: { surface: token("#3b2f4a"), error: token("#ff9a8a") },
        },
      },
    };
    expect(() => assertSurfaceScopeParity(file)).not.toThrow();
  });
});

describe("assertIdentityScopeParity", () => {
  const paint = () => ({
    identity: {
      fill: token("#111111"),
      stroke: token("#222222"),
      glyph: token("#222222"),
      edge: token("#222222"),
    },
  });
  const slot = () => ({
    light: paint(),
    dark: paint(),
    "light-more": paint(),
    "dark-more": paint(),
  });

  it("accepts a slot declaring all four modes", () => {
    expect(() =>
      assertIdentityScopeParity({ "identity-scope": { "place-1": slot() } })
    ).not.toThrow();
  });

  it("rejects a slot missing a theme", () => {
    const { dark: _dark, ...noDark } = slot();
    expect(() => assertIdentityScopeParity({ "identity-scope": { "place-1": noDark } })).toThrow(
      /place-1.*no "dark" group/
    );
  });

  it("rejects a slot whose modes declare different keys", () => {
    const bad = { ...slot(), dark: { identity: { fill: token("#111111") } } };
    expect(() => assertIdentityScopeParity({ "identity-scope": { "place-1": bad } })).toThrow(
      /place-1.*diverge/
    );
  });
});
