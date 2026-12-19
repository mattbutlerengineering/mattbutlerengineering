import { describe, it, expect } from "vitest";
import { proposeFormPatch } from "./gen-form-fill-tools.js";

describe("proposeFormPatch", () => {
  it("rejects an unknown form", () => {
    const result = proposeFormPatch({ form: "notAForm", data: {} });
    expect(result).toEqual({ ok: false, error: "Unknown form." });
  });

  it("rejects a missing or non-string form", () => {
    expect(proposeFormPatch({ data: {} })).toEqual({ ok: false, error: "Unknown form." });
    expect(proposeFormPatch({ form: 123, data: {} })).toEqual({
      ok: false,
      error: "Unknown form.",
    });
    expect(proposeFormPatch(null)).toEqual({ ok: false, error: "Unknown form." });
  });

  it("accepts a valid partial patch and returns only the parsed fields", () => {
    const result = proposeFormPatch({
      form: "walkIn",
      data: { guestName: "Jo", partySize: "4" },
    });
    expect(result).toEqual({
      ok: true,
      patch: { form: "walkIn", data: { guestName: "Jo", partySize: "4" } },
    });
  });

  it("rejects a patch that sets no fields", () => {
    const result = proposeFormPatch({ form: "walkIn", data: {} });
    expect(result).toEqual({ ok: false, error: "The patch sets no fields." });
  });

  it("rejects a field outside the form's schema (.strict())", () => {
    const result = proposeFormPatch({
      form: "walkIn",
      data: { guestName: "Jo", startTime: "19:00" },
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an invalid enum value", () => {
    const result = proposeFormPatch({
      form: "walkIn",
      data: { occasion: "not_a_real_occasion" },
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a malformed 24-hour time", () => {
    const result = proposeFormPatch({
      form: "editReservation",
      data: { startTime: "25:61" },
    });
    expect(result.ok).toBe(false);
  });

  it("accepts a well-formed 24-hour time", () => {
    const result = proposeFormPatch({
      form: "editReservation",
      data: { startTime: "19:00" },
    });
    expect(result).toEqual({
      ok: true,
      patch: { form: "editReservation", data: { startTime: "19:00" } },
    });
  });

  it("rejects a calendar date that has the right shape but does not exist", () => {
    const result = proposeFormPatch({
      form: "specialDates",
      data: { dates: "2026-02-31" },
    });
    expect(result.ok).toBe(false);
  });

  it("accepts an empty string for an optional count field (clears the rule)", () => {
    const result = proposeFormPatch({
      form: "bookingRules",
      data: { daysAhead: "" },
    });
    expect(result).toEqual({
      ok: true,
      patch: { form: "bookingRules", data: { daysAhead: "" } },
    });
  });

  it("rejects an optional count field outside its range", () => {
    const result = proposeFormPatch({
      form: "bookingRules",
      data: { largestParty: "101" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/between 1 and 100/);
  });

  it("enforces numeral min/max boundaries and full-string digit matching", () => {
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "1" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "8" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "0" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "9" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "4x" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "walkIn", data: { partySize: "x4" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "editReservation", data: { partySize: "12" } }).ok).toBe(true);
  });

  it("enforces optionalCount min/max boundaries and digit-only format", () => {
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "0" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "730" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "731" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "bookingRules", data: { largestParty: "1" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "bookingRules", data: { largestParty: "100" } }).ok).toBe(true);
    expect(proposeFormPatch({ form: "bookingRules", data: { largestParty: "0" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "12a" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "a12" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "bookingRules", data: { daysAhead: "abc" } }).ok).toBe(false);
  });

  it("rejects leading or trailing junk on clock times and calendar dates", () => {
    expect(proposeFormPatch({ form: "editReservation", data: { startTime: "19:00x" } }).ok).toBe(
      false
    );
    expect(proposeFormPatch({ form: "editReservation", data: { startTime: "x19:00" } }).ok).toBe(
      false
    );
    expect(proposeFormPatch({ form: "newReservation", data: { date: "2026-12-04" } }).ok).toBe(
      true
    );
    expect(proposeFormPatch({ form: "newReservation", data: { date: "2026-12-04x" } }).ok).toBe(
      false
    );
    expect(proposeFormPatch({ form: "newReservation", data: { date: "x2026-12-04" } }).ok).toBe(
      false
    );
  });

  it("validates specialDates lists: real dates, exact YYYY-MM-DD format, and max 31 items", () => {
    expect(
      proposeFormPatch({ form: "specialDates", data: { dates: "2026-12-24,2026-12-25" } }).ok
    ).toBe(true);
    const thirtyOne = Array.from(
      { length: 31 },
      (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`
    ).join(",");
    expect(proposeFormPatch({ form: "specialDates", data: { dates: thirtyOne } }).ok).toBe(true);
    expect(
      proposeFormPatch({ form: "specialDates", data: { dates: `${thirtyOne},2027-01-01` } }).ok
    ).toBe(false);
    for (const bad of [
      "2026-12-24,2026-02-31",
      "2026-1-04",
      "2026-12-4",
      "2026-12-04x",
      "x2026-12-04",
      "abcd-12-04",
      "2026-ab-04",
      "2026-12-ab",
    ]) {
      expect(proposeFormPatch({ form: "specialDates", data: { dates: bad } }).ok).toBe(false);
    }
  });

  it("validates weekday lists, channels, and service name length", () => {
    expect(
      proposeFormPatch({
        form: "regularHours",
        data: { service: "a".repeat(40), days: "mon,tue,fri" },
      }).ok
    ).toBe(true);
    expect(proposeFormPatch({ form: "regularHours", data: { service: "a".repeat(41) } }).ok).toBe(
      false
    );
    expect(proposeFormPatch({ form: "regularHours", data: { days: "mon,funday" } }).ok).toBe(false);
    expect(
      proposeFormPatch({
        form: "regularHours",
        data: { days: "sun,mon,tue,wed,thu,fri,sat,sun" },
      }).ok
    ).toBe(false);
    expect(
      proposeFormPatch({ form: "closeVenue", data: { what: "booking", channels: "online,phone" } })
        .ok
    ).toBe(true);
    expect(proposeFormPatch({ form: "closeVenue", data: { channels: "sms" } }).ok).toBe(false);
  });
});
