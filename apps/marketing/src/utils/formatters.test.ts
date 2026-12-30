import { describe, it, expect } from "vitest";
import {
  statusVariant,
  statusLabel,
  overallStatus,
  formatSensorStatus,
  getSensorVariant,
  formatPercent,
  clampPercent,
  formatRatio,
  formatWallClock,
  formatDate,
  formatEvalWindow,
  formatMeasuredAt,
  formatTimestamp,
  formatTimestampWithZone,
  isStale,
  isReportStale,
} from "./formatters.js";
import type { ServiceStatus } from "./formatters.js";

describe("statusVariant", () => {
  it("returns success for ok", () => {
    expect(statusVariant("ok")).toBe("success");
  });

  it("returns warning for degraded", () => {
    expect(statusVariant("degraded")).toBe("warning");
  });

  it("returns error for error", () => {
    expect(statusVariant("error")).toBe("error");
  });

  it("returns neutral for unknown status", () => {
    expect(statusVariant("loading")).toBe("neutral");
    expect(statusVariant("unknown")).toBe("neutral");
  });
});

describe("statusLabel", () => {
  it("returns Operational for ok", () => {
    expect(statusLabel("ok")).toBe("Operational");
  });

  it("returns Degraded for degraded", () => {
    expect(statusLabel("degraded")).toBe("Degraded");
  });

  it("returns Down for error", () => {
    expect(statusLabel("error")).toBe("Down");
  });

  it("returns Checking... for loading", () => {
    expect(statusLabel("loading")).toBe("Checking...");
  });

  it("returns Unknown for unknown status", () => {
    expect(statusLabel("unknown")).toBe("Unknown");
  });
});

describe("overallStatus", () => {
  const makeStatus = (status: ServiceStatus["status"]): ServiceStatus => ({
    name: "test",
    url: "/test",
    status,
  });

  it("returns loading when any service is loading", () => {
    const statuses = [makeStatus("ok"), makeStatus("loading"), makeStatus("error")];
    expect(overallStatus(statuses)).toBe("loading");
  });

  it("returns ok when all services are ok", () => {
    const statuses = [makeStatus("ok"), makeStatus("ok")];
    expect(overallStatus(statuses)).toBe("ok");
  });

  it("returns error when any service has error and none loading", () => {
    const statuses = [makeStatus("ok"), makeStatus("error")];
    expect(overallStatus(statuses)).toBe("error");
  });

  it("returns degraded when mixed ok/degraded and no errors", () => {
    const statuses = [makeStatus("ok"), makeStatus("degraded")];
    expect(overallStatus(statuses)).toBe("degraded");
  });
});

describe("formatSensorStatus", () => {
  it("returns Available for true", () => {
    expect(formatSensorStatus(true)).toBe("Available");
  });

  it("returns Unavailable for false", () => {
    expect(formatSensorStatus(false)).toBe("Unavailable");
  });
});

describe("getSensorVariant", () => {
  it("returns success for available", () => {
    expect(getSensorVariant(true)).toBe("success");
  });

  it("returns warning for unavailable", () => {
    expect(getSensorVariant(false)).toBe("warning");
  });
});

describe("formatPercent", () => {
  it("formats integer percentage value", () => {
    expect(formatPercent(100)).toBe("100%");
  });

  it("formats zero", () => {
    expect(formatPercent(0)).toBe("0%");
  });

  it("rounds to one decimal when not whole", () => {
    expect(formatPercent(95.5)).toBe("95.5%");
  });

  it("returns em dash for non-finite values", () => {
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatPercent(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("clampPercent", () => {
  it("clamps values into [0, 100] and returns 0 for non-finite inputs", () => {
    expect(clampPercent(-10)).toBe(0);
    expect(clampPercent(42.5)).toBe(42.5);
    expect(clampPercent(150)).toBe(100);
    expect(clampPercent(Number.NaN)).toBe(0);
    expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("formatRatio", () => {
  it("formats a ratio (0-1) as percentage with one decimal", () => {
    expect(formatRatio(0.951)).toBe("95.1%");
  });

  it("formats zero ratio", () => {
    expect(formatRatio(0)).toBe("0.0%");
  });

  it("formats 1.0 as 100.0%", () => {
    expect(formatRatio(1)).toBe("100.0%");
  });

  it("returns em dash for non-finite values", () => {
    expect(formatRatio(Number.NaN)).toBe("—");
    expect(formatRatio(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatRatio(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatWallClock", () => {
  it("formats hours and days", () => {
    expect(formatWallClock(0.4)).toBe("1 hour");
    expect(formatWallClock(5)).toBe("5 hours");
    expect(formatWallClock(24)).toBe("1 day");
    expect(formatWallClock(48)).toBe("2 days");
  });

  it("returns em dash for non-finite values", () => {
    expect(formatWallClock(Number.NaN)).toBe("—");
    expect(formatWallClock(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatWallClock(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatDate", () => {
  it("formats ISO date string to readable format", () => {
    const result = formatDate("2026-05-09T05:48:08.683Z");
    expect(result).toContain("2026");
    expect(result).toContain("May");
  });

  it("returns Unknown for invalid date strings", () => {
    expect(formatDate("not-a-date")).toBe("Unknown");
    expect(formatDate("")).toBe("Unknown");
  });
});

describe("formatMeasuredAt", () => {
  it("formats the ISO timestamp as a readable date", () => {
    expect(formatMeasuredAt("2026-07-29T00:00:00.000Z")).toBe("July 29, 2026");
  });

  it("reads the date in UTC so the label does not shift with the viewer's timezone", () => {
    // Midnight UTC is the previous day in every negative-offset zone; pinning to
    // UTC keeps the rendered date identical to the one the build recorded.
    expect(formatMeasuredAt("2026-01-01T00:30:00.000Z")).toBe("January 1, 2026");
  });

  it("returns Unknown instead of throwing RangeError on invalid dates", () => {
    expect(formatMeasuredAt("not-a-date")).toBe("Unknown");
    expect(formatMeasuredAt("")).toBe("Unknown");
  });
});

describe("formatTimestamp", () => {
  it("formats ISO timestamp to readable date", () => {
    const result = formatTimestamp("2026-05-09T05:48:08.683Z");
    expect(result).toContain("2026");
    expect(result).toContain("May");
  });

  it("handles null gracefully", () => {
    expect(formatTimestamp(null)).toBe("Never");
  });

  it("handles undefined gracefully", () => {
    expect(formatTimestamp(undefined)).toBe("Never");
  });

  it("returns Unknown for invalid date strings", () => {
    expect(formatTimestamp("not-a-date")).toBe("Unknown");
    expect(formatTimestamp("")).toBe("Unknown");
  });
});

describe("formatTimestampWithZone", () => {
  it("formats valid timestamps in UTC", () => {
    expect(formatTimestampWithZone("2026-05-09T05:48:00.000Z")).toContain("UTC");
  });

  it("handles null and undefined gracefully", () => {
    expect(formatTimestampWithZone(null)).toBe("Never");
    expect(formatTimestampWithZone(undefined)).toBe("Never");
  });

  it("returns Unknown instead of throwing RangeError on invalid dates", () => {
    expect(formatTimestampWithZone("not-a-date")).toBe("Unknown");
    expect(formatTimestampWithZone("")).toBe("Unknown");
  });
});

describe("isStale", () => {
  it("returns false when generatedAt is within the 14-day freshness window", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();
    expect(isStale(generatedAt, now)).toBe(false);
  });

  it("returns false exactly at the 14-day boundary", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
    expect(isStale(generatedAt, now)).toBe(false);
  });

  it("returns true when generatedAt exceeds the 14-day freshness window", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000).toISOString();
    expect(isStale(generatedAt, now)).toBe(true);
  });

  it("treats unparseable generatedAt or invalid now as stale", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    expect(isStale("not-a-date", now)).toBe(true);
    expect(isStale("", now)).toBe(true);
    expect(isStale("2026-07-30T00:00:00Z", new Date("invalid"))).toBe(true);
  });
});

describe("isReportStale", () => {
  it("returns false at 25h59m old (just under the 26h threshold)", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - (25 * 60 + 59) * 60 * 1000).toISOString();
    expect(isReportStale(generatedAt, 26, now)).toBe(false);
  });

  it("returns false exactly at the 26h boundary", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString();
    expect(isReportStale(generatedAt, 26, now)).toBe(false);
  });

  it("returns true at 26h01m old (just over the 26h threshold)", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const generatedAt = new Date(now.getTime() - (26 * 60 + 1) * 60 * 1000).toISOString();
    expect(isReportStale(generatedAt, 26, now)).toBe(true);
  });

  it("defaults the threshold to 26 hours", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    const exactly26h = new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString();
    const justOver26h = new Date(now.getTime() - (26 * 60 + 1) * 60 * 1000).toISOString();
    expect(isReportStale(exactly26h, undefined, now)).toBe(false);
    expect(isReportStale(justOver26h, undefined, now)).toBe(true);
  });

  it("treats unparseable generatedAt, invalid now, or non-finite threshold as stale", () => {
    const now = new Date("2026-07-30T00:00:00Z");
    expect(isReportStale("not-a-date", 26, now)).toBe(true);
    expect(isReportStale("", 26, now)).toBe(true);
    expect(isReportStale("2026-07-30T00:00:00Z", 26, new Date("invalid"))).toBe(true);
    expect(isReportStale("2026-07-30T00:00:00Z", Number.NaN, now)).toBe(true);
  });
});

describe("formatEvalWindow (#15031)", () => {
  it.each([
    [{ evalsWindowDays: 30, evalsResultCount: 14 }, "30-day average of 14 task results"],
    [{ evalsWindowDays: 30, evalsResultCount: 1 }, "30-day average of 1 task result"],
    [{ evalsWindowDays: 30, evalsResultCount: null }, null],
    [{}, null],
  ])("%o reads %s", (behavioral, expected) => {
    expect(formatEvalWindow(behavioral)).toBe(expected);
  });
});
