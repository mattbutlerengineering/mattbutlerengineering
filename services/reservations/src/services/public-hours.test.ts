import { describe, expect, it, vi } from "vitest";
import { PublicVenueConfigSchema } from "@mbe/types";

const rows = vi.hoisted(() => ({ current: [] as object[] }));
vi.mock("./database.js", () => ({
  prisma: {
    dateException: { findMany: vi.fn(async () => []) },
    weeklyScheduleService: { findMany: vi.fn(async () => rows.current) },
  },
}));

const { publicOperatingHours } = await import("./public-hours.js");

const venue = {
  id: "v1",
  ianaTimezone: "UTC",
  operatingHours: { friday: { open: "12:00", close: "22:00" } },
};

describe("publicOperatingHours: a day with a gap between services", () => {
  it("lists each period, and the response schema keeps them", async () => {
    rows.current = [
      { weekday: 5, opensAt: 1080, closesAt: 1320 },
      { weekday: 5, opensAt: 720, closesAt: 840 },
    ];
    const hours = await publicOperatingHours(venue);
    const periods = [
      { open: "12:00", close: "14:00" },
      { open: "18:00", close: "22:00" },
    ];
    expect(hours).toEqual({ friday: { open: "12:00", close: "22:00", periods } });
    const parsed = PublicVenueConfigSchema.shape.operatingHours.parse(hours);
    expect(parsed?.friday?.periods).toEqual(periods);
  });

  it("adds none when the services touch or overlap", async () => {
    rows.current = [
      { weekday: 5, opensAt: 720, closesAt: 1080 },
      { weekday: 5, opensAt: 1080, closesAt: 1320 },
    ];
    expect(await publicOperatingHours(venue)).toEqual(venue.operatingHours);
  });

  it("adds none when the stored hours do not match the services", async () => {
    rows.current = [
      { weekday: 5, opensAt: 660, closesAt: 840 },
      { weekday: 5, opensAt: 1080, closesAt: 1320 },
    ];
    expect(await publicOperatingHours(venue)).toEqual(venue.operatingHours);
  });
});
