import { describe, expect, it } from "vitest";

describe("the live status feed (#15252)", () => {
  const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
    query: "?raw",
    import: "default",
    eager: true,
  });

  it("is never drawn without the bookings by a page that reads it", () => {
    const readers = Object.entries(sources).filter(
      ([path, source]) => !path.endsWith("useSSESync.tsx") && source.includes("useTableStatuses()")
    );
    expect(readers.length).toBeGreaterThan(0);
    expect(readers.filter(([, source]) => !source.includes("liveFloorStatuses("))).toEqual([]);
  });
});
