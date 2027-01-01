import { describe, expect, it } from "vitest";
import { openWindowsOf } from "./open-windows.js";

const service = (venueServiceId: string, opensAt: number, closesAt: number) => ({
  venueServiceId,
  opensAt,
  closesAt,
});
const LUNCH = service("lunch", 660, 900);
const DINNER = service("dinner", 1020, 1380);

describe("openWindowsOf", () => {
  it("counts the time between two services as open", () => {
    expect(openWindowsOf([DINNER, LUNCH], [])).toEqual([{ from: 660, to: 1380 }]);
  });

  it("leaves the time between two services closed when asked to split", () => {
    expect(openWindowsOf([DINNER, LUNCH], [], { splitBetweenServices: true })).toEqual([
      { from: 660, to: 900 },
      { from: 1020, to: 1380 },
    ]);
  });

  it("joins services that overlap or touch when asked to split", () => {
    const services = [service("a", 660, 900), service("b", 840, 1020), service("c", 1020, 1200)];
    expect(openWindowsOf(services, [], { splitBetweenServices: true })).toEqual([
      { from: 660, to: 1200 },
    ]);
  });

  it("takes a venue closure out", () => {
    const early = { targetKind: "venue" as const, from: 1200, to: 1440 };
    expect(openWindowsOf([DINNER], [early])).toEqual([{ from: 1020, to: 1200 }]);
  });

  it("leaves the gap a closed service makes", () => {
    const noTea = { targetKind: "service" as const, from: 900, to: 1020, venueServiceId: "tea" };
    expect(openWindowsOf([LUNCH, DINNER], [noTea])).toEqual([
      { from: 660, to: 900 },
      { from: 1020, to: 1380 },
    ]);
  });

  it("stays open when only tables or online booking are closed", () => {
    const closures = (["tables", "booking"] as const).map((targetKind) => ({
      targetKind,
      from: 0,
      to: 1440,
    }));
    expect(openWindowsOf([DINNER], closures)).toEqual([{ from: 1020, to: 1380 }]);
  });
});
