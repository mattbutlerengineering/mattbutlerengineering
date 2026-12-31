import { describe, it, expect } from "vitest";
import { nightOfVenueFields, venueAddressLine } from "./night-of-venue.js";

const ADDRESS = {
  line1: "1 Oak St",
  city: "Portland",
  region: "OR",
  postalCode: "97201",
  country: "US",
};

describe("nightOfVenueFields", () => {
  it("returns the validated public address and the trimmed tonight note", () => {
    expect(
      nightOfVenueFields({
        tonightNote: "  Patio's open, dress warm  ",
        profile: { address: { ...ADDRESS, ownerSsn: "000" }, website: "https://oak.example" },
      })
    ).toEqual({ address: ADDRESS, tonightNote: "Patio's open, dress warm" });
  });

  it("returns the venue's phone, trimmed, and leaves out one that is not usable text (#15407)", () => {
    expect(nightOfVenueFields({ phone: " 555 0142 " })).toEqual({ phone: "555 0142" });
    expect(nightOfVenueFields({ phone: "5".repeat(40) }).phone).toBe("5".repeat(40));
    for (const phone of [5550142, "   ", null, { number: "555" }, "5".repeat(41)]) {
      expect(nightOfVenueFields({ phone })).toEqual({});
    }
  });

  it("allows a note of exactly 200 characters", () => {
    expect(nightOfVenueFields({ tonightNote: "x".repeat(200) }).tonightNote).toBe("x".repeat(200));
  });

  it.each([
    ["no settings", null],
    ["empty settings", {}],
    ["blank note", { tonightNote: "   " }],
    ["non-string note", { tonightNote: 42 }],
    ["note over 200 characters", { tonightNote: "x".repeat(201) }],
    ["invalid address", { profile: { address: { line1: "" } } }],
    ["non-object profile", { profile: "nope" }],
  ])("omits both fields for %s", (_name, settings) => {
    const fields = nightOfVenueFields(settings);
    expect(fields.address).toBeUndefined();
    expect(fields.tonightNote).toBeUndefined();
  });
});

describe("venueAddressLine (#14718)", () => {
  it("writes the saved address on one line, skipping an empty second line", () => {
    expect(venueAddressLine({ profile: { address: ADDRESS } })).toBe(
      "1 Oak St, Portland, OR 97201, US"
    );
    expect(venueAddressLine({ profile: { address: { ...ADDRESS, line2: "Suite 4" } } })).toBe(
      "1 Oak St, Suite 4, Portland, OR 97201, US"
    );
  });

  it.each([
    ["no settings", null],
    ["no address", { profile: {} }],
    ["an invalid address", { profile: { address: { line1: "" } } }],
  ])("is null for %s", (_name, settings) => {
    expect(venueAddressLine(settings)).toBeNull();
  });
});
