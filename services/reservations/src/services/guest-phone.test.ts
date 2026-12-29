import { describe, it, expect } from "vitest";
import { normalizeGuestPhone, phoneCountryOf } from "./guest-phone.js";

describe("normalizeGuestPhone (#14279)", () => {
  it("stores the same value for differently typed numbers", () => {
    expect(normalizeGuestPhone("+15551234567", null)).toBe("+15551234567");
    expect(normalizeGuestPhone("+1 (555) 123-4567", null)).toBe("+15551234567");
    expect(normalizeGuestPhone(" +1-555-123-4567 ", null)).toBe("+15551234567");
  });
  it("keeps a number without a leading + as digits only", () => {
    expect(normalizeGuestPhone("(555) 123-4567", null)).toBe("5551234567");
  });
  it("returns null for empty or digitless input", () => {
    expect(normalizeGuestPhone("", null)).toBeNull();
    expect(normalizeGuestPhone("  ", null)).toBeNull();
    expect(normalizeGuestPhone("abc", null)).toBeNull();
    expect(normalizeGuestPhone(undefined, null)).toBeNull();
    expect(normalizeGuestPhone(null, null)).toBeNull();
  });
});

describe("a number typed without a country code (#14400)", () => {
  it.each([
    ["(555) 123-4567", "US", "+15551234567"],
    ["1 555 123 4567", "CA", "+15551234567"],
    ["020 7946 0958", "GB", "+442079460958"],
    ["55 1234 5678", "MX", "+525512345678"],
  ] as const)("reads %s in %s as %s", (typed, country, stored) => {
    expect(normalizeGuestPhone(typed, country)).toBe(stored);
  });

  it("leaves a number that already has a code alone", () => {
    expect(normalizeGuestPhone("+44 20 7946 0958", "US")).toBe("+442079460958");
  });

  it("drops a bracketed trunk zero after the code", () => {
    expect(normalizeGuestPhone("+44 (0)7700 900123", null)).toBe("+447700900123");
    expect(normalizeGuestPhone("07700 900123", "GB")).toBe("+447700900123");
    expect(normalizeGuestPhone("+39 06 1234 5678", null)).toBe("+390612345678");
  });

  it.each([
    ["from another country", "06 12 34 56 78", "0612345678"],
    ["too short for the country", "123-4567", "1234567"],
    ["shared behind an extension", "(555) 123-4567 ext 9", "55512345679"],
    ["a placeholder", "000-000-0000", "0000000000"],
  ])("does not guess a code for a number that is %s", (_case, typed, stored) => {
    expect(normalizeGuestPhone(typed, "US")).toBe(stored);
  });
});

describe("phoneCountryOf", () => {
  const settings = (country: string) => ({
    profile: {
      address: { line1: "1 Main", city: "Leeds", region: "W Yorks", postalCode: "LS1", country },
    },
  });

  it("is the country in the venue's address", () => {
    expect(phoneCountryOf(settings("gb"))).toBe("GB");
  });

  it("is null without an address, or for a country with no phone plan", () => {
    expect(phoneCountryOf(null)).toBeNull();
    expect(phoneCountryOf({})).toBeNull();
    expect(phoneCountryOf(settings("ZZ"))).toBeNull();
  });
});
