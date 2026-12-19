import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { describeErrors } from "./describe-errors.js";

// Echo the key, so the test pins which label each field resolves to.
const t = ((key: string) => key) as unknown as TFunction;

describe("describeErrors", () => {
  it("labels a known field before its message", () => {
    expect(describeErrors({ partySize: "must be a whole number" }, t)).toBe(
      "formChat.fields.partySize: must be a whole number"
    );
  });

  it("joins multiple errors with a semicolon", () => {
    expect(
      describeErrors({ partySize: "must be a whole number", guestName: "is required" }, t)
    ).toBe(
      "formChat.fields.partySize: must be a whole number; formChat.fields.guestName: is required"
    );
  });

  it("falls back to the bare message for a field with no label", () => {
    expect(describeErrors({ someUnmappedField: "is invalid" }, t)).toBe("is invalid");
  });

  it("returns an empty string for no errors", () => {
    expect(describeErrors({}, t)).toBe("");
  });
});
