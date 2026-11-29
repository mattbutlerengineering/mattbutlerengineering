import { describe, expect, it } from "vitest";
import { availabilityPath, readWalkAddress, walkPathForTime } from "./availability-address.js";

describe("walk address", () => {
  it("round-trips the whole request through the URL", () => {
    const path = availabilityPath({
      view: "walk",
      date: "2026-12-07",
      time: "19:30",
      partySize: 6,
      channel: "phone",
    });
    expect(path).toBe(
      "/availability/explain/walk?date=2026-12-07&partySize=6&time=19:30&channel=phone"
    );
    const [, search] = path.split("?");
    expect(readWalkAddress({ search: `?${search}` })).toEqual({
      date: "2026-12-07",
      time: "19:30",
      partySize: 6,
      channel: "phone",
    });
  });

  it("reads defaults for a bare address", () => {
    expect(readWalkAddress({ search: "" })).toEqual({
      date: null,
      time: "19:00",
      partySize: 2,
      channel: "online",
    });
  });

  it("drops each invalid field on its own", () => {
    expect(
      readWalkAddress({ search: "?date=2026-02-31&time=30:00&partySize=99&channel=fax" })
    ).toEqual({ date: null, time: "19:00", partySize: 2, channel: "online" });
    expect(readWalkAddress({ search: "?date=2026-12-07&time=nope" }).date).toBe("2026-12-07");
  });

  it("builds the walk for an Explain row, past midnight included", () => {
    expect(
      walkPathForTime({ date: "2026-12-04", minute: 1140, partySize: 4, channel: "online" })
    ).toBe("/availability/explain/walk?date=2026-12-04&partySize=4&time=19:00&channel=online");
    expect(
      walkPathForTime({ date: "2026-12-04", minute: 1530, partySize: 2, channel: "phone" })
    ).toContain("time=25:30");
  });

  it("pads a one-digit hour and accepts a service past midnight", () => {
    expect(readWalkAddress({ search: "?time=9:05" }).time).toBe("09:05");
    expect(readWalkAddress({ search: "?time=25:30" }).time).toBe("25:30");
  });
});
