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
  });
});
