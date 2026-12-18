import { describe, it, expect } from "vitest";
import { isValidGuestPhone } from "./guest-phone.js";

describe("isValidGuestPhone", () => {
  it("accepts E.164, 10-digit US, and formatted numbers", () => {
    expect(isValidGuestPhone("+15551234567")).toBe(true);
    expect(isValidGuestPhone("5551234567")).toBe(true);
    expect(isValidGuestPhone("(555) 123-4567")).toBe(true);
  });

  it("rejects too few digits, blank, and punctuation with no real digits", () => {
    expect(isValidGuestPhone("123456")).toBe(false);
    expect(isValidGuestPhone("")).toBe(false);
    expect(isValidGuestPhone("-------")).toBe(false);
  });

  it("rejects a phone with fewer than 7 digits even when punctuation pads the length", () => {
    expect(isValidGuestPhone("-------1")).toBe(false);
  });
});
