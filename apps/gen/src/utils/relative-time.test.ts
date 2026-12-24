import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { relativeTime } from "./relative-time.js";

describe("relativeTime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should return near-zero time for current time", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T12:00:00Z"));
    expect(result).toMatch(/now|0 seconds ago|0 seconds/);
  });

  it("should return seconds in the past", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T11:59:55Z"));
    expect(result).toContain("seconds ago");
  });

  it("should return minutes in the past", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T11:55:00Z"));
    expect(result).toContain("minutes ago");
  });

  it("should return hours in the past", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T09:00:00Z"));
    expect(result).toContain("hours ago");
  });

  it("should return negative for future times", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T12:00:30Z"));
    expect(result).toContain("in");
  });

  it("should return negative minutes for future times", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    const result = relativeTime(new Date("2025-01-01T12:05:00Z"));
    expect(result).toContain("in");
  });

  it('returns "Unknown" for an invalid date instead of throwing', () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    expect(relativeTime(new Date("invalid"))).toBe("Unknown");
    expect(relativeTime(new Date(Number.NaN))).toBe("Unknown");
  });

  it("keeps 23-hour differences in hours", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    expect(relativeTime(new Date("2024-12-31T13:00:00Z"))).toBe("23 hours ago");
  });

  it("formats 24-hour and multi-day past dates in days", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    expect(relativeTime(new Date("2024-12-31T12:00:00Z"))).toBe("yesterday");
    expect(relativeTime(new Date("2024-12-29T12:00:00Z"))).toBe("3 days ago");
  });

  it("formats multi-day future dates in days", () => {
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
    expect(relativeTime(new Date("2025-01-03T12:00:00Z"))).toBe("in 2 days");
  });
});
