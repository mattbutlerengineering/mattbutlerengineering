import { describe, it, expect } from "vitest";
import { normalizeGuestPhone } from "./guest-phone.js";

describe("normalizeGuestPhone (#14279)", () => {
  it("stores the same value for differently typed numbers", () => {
    expect(normalizeGuestPhone("+15551234567")).toBe("+15551234567");
    expect(normalizeGuestPhone("+1 (555) 123-4567")).toBe("+15551234567");
    expect(normalizeGuestPhone(" +1-555-123-4567 ")).toBe("+15551234567");
  });
  it("keeps a number without a leading + as digits only", () => {
    expect(normalizeGuestPhone("(555) 123-4567")).toBe("5551234567");
  });
  it("returns null for empty or digitless input", () => {
    expect(normalizeGuestPhone("")).toBeNull();
    expect(normalizeGuestPhone("  ")).toBeNull();
    expect(normalizeGuestPhone("abc")).toBeNull();
    expect(normalizeGuestPhone(undefined)).toBeNull();
    expect(normalizeGuestPhone(null)).toBeNull();
  });
});
