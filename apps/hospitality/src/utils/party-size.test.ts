import { describe, it, expect } from "vitest";
import { isOtherPartySizeInvalid } from "./party-size.js";

describe("isOtherPartySizeInvalid", () => {
  it("is valid when the field is empty (a preset is in use)", () => {
    expect(isOtherPartySizeInvalid("")).toBe(false);
  });

  it("is valid for a positive integer", () => {
    expect(isOtherPartySizeInvalid("12")).toBe(false);
  });

  it("is invalid for zero", () => {
    expect(isOtherPartySizeInvalid("0")).toBe(true);
  });

  it("is invalid for a negative number", () => {
    expect(isOtherPartySizeInvalid("-3")).toBe(true);
  });

  it("is invalid for a decimal", () => {
    expect(isOtherPartySizeInvalid("3.5")).toBe(true);
  });

  it("is invalid for non-numeric text", () => {
    expect(isOtherPartySizeInvalid("abc")).toBe(true);
  });

  it("is invalid for scientific notation", () => {
    expect(isOtherPartySizeInvalid("1e2")).toBe(true);
  });

  it("is invalid for a hex literal", () => {
    expect(isOtherPartySizeInvalid("0x10")).toBe(true);
  });
});
