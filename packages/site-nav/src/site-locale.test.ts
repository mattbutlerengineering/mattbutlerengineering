import { describe, it, expect } from "vitest";
import { siteLocale } from "./site-locale.js";

describe("siteLocale", () => {
  it.each([
    [["en-US"], "en-US"],
    [["en-GB"], "en-GB"],
    [["en-AU"], "en-US"],
    [["es-ES"], "es-MX"],
    [["fr-FR"], "fr-CA"],
    [["de-DE", "fr-CA"], "fr-CA"],
    [["de-DE"], "en-US"],
    [[], "en-US"],
  ])("maps %j to %s", (languages, expected) => {
    expect(siteLocale(languages)).toBe(expected);
  });
});
