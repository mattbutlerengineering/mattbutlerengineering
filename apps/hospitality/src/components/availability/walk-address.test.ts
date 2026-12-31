import { describe, expect, it } from "vitest";
import {
  availabilityPath,
  readExplainAddress,
  walkMinuteOf,
  walkTimeOf,
} from "./availability-address.js";

describe("the walk an Explain address names", () => {
  it("round-trips the whole request", () => {
    const request = {
      date: "2026-12-07",
      time: "19:30",
      partySize: 6,
      channel: "phone",
    } as const;
    const path = availabilityPath({ view: "explain", ...request });
    expect(path).toBe("/availability/explain?date=2026-12-07&partySize=6&time=19:30&channel=phone");
    expect(readExplainAddress({ search: path.slice(path.indexOf("?")) })).toEqual(request);
  });

  it("opens none without a time, and says nothing of the channel then", () => {
    expect(availabilityPath({ view: "explain", date: "2026-12-07", channel: "phone" })).toBe(
      "/availability/explain?date=2026-12-07"
    );
    for (const search of ["", "?time=nope", "?time=30:00", "?time=19:75"]) {
      expect(readExplainAddress({ search }).time, search).toBeNull();
    }
    expect(readExplainAddress({ search: "?time=19:00&channel=fax" }).channel).toBe("online");
  });

  it("keeps a time after midnight on the night it belongs to", () => {
    expect(walkTimeOf(1530)).toBe("25:30");
    expect(walkMinuteOf("25:30")).toBe(1530);
    expect(readExplainAddress({ search: "?time=25:30" }).time).toBe("25:30");
    expect(readExplainAddress({ search: "?time=9:05" }).time).toBe("09:05");
  });
});
