import { describe, it, expect } from "vitest";
import { isProfileEmail } from "./guest-profile-email.js";

describe("isProfileEmail", () => {
  it("matches when both emails are the same", () => {
    expect(isProfileEmail("jane@example.com", "jane@example.com")).toBe(true);
  });

  it("matches regardless of case", () => {
    expect(isProfileEmail("Jane@Example.com", "jane@EXAMPLE.com")).toBe(true);
  });

  it("does not match a different email", () => {
    expect(isProfileEmail("jane@example.com", "other@example.com")).toBe(false);
  });

  it("fails closed when the profile email is null", () => {
    expect(isProfileEmail(null, "jane@example.com")).toBe(false);
  });

  it("fails closed when the profile email is undefined", () => {
    expect(isProfileEmail(undefined, "jane@example.com")).toBe(false);
  });

  it("fails closed when the booking email is null", () => {
    expect(isProfileEmail("jane@example.com", null)).toBe(false);
  });

  it("fails closed when the booking email is undefined", () => {
    expect(isProfileEmail("jane@example.com", undefined)).toBe(false);
  });

  it("fails closed when both emails are absent", () => {
    expect(isProfileEmail(null, null)).toBe(false);
    expect(isProfileEmail(undefined, undefined)).toBe(false);
  });
});
