import { describe, expect, it } from "vitest";
import { editedSource } from "./edited-source.js";

const TONIGHT = {
  source: "tonight" as const,
  startsOn: "2027-06-10",
  endsOn: "2027-06-10",
  expiresAt: "2027-06-11T03:00:00.000Z",
};

describe("editedSource (#14834)", () => {
  it("keeps a tonight change, and when it ends, while it covers the same single night", () => {
    expect(editedSource(TONIGHT, { startsOn: "2027-06-10", endsOn: "2027-06-10" })).toEqual({
      source: "tonight",
      expiresAt: TONIGHT.expiresAt,
    });
  });

  it.each([
    ["a longer range", { startsOn: "2027-06-10", endsOn: "2027-06-13" }],
    ["another night", { startsOn: "2027-06-12", endsOn: "2027-06-12" }],
    ["until reopened", { startsOn: "2027-06-10", endsOn: null }],
  ])("makes it an ordinary rule once it covers %s", (_name, dates) => {
    expect(editedSource(TONIGHT, dates)).toEqual({ source: "manual" });
  });

  it("makes it an ordinary rule when it turns into another kind of rule", () => {
    const night = { startsOn: "2027-06-10", endsOn: "2027-06-10" };
    expect(editedSource(TONIGHT, { ...night, kindChanged: true })).toEqual({ source: "manual" });
  });

  it("leaves the source of any other rule alone, and calls a new one manual", () => {
    const pause = { source: "pause" as const, startsOn: "2027-06-10", endsOn: "2027-06-10" };
    expect(editedSource(pause, { startsOn: "2027-06-10", endsOn: "2027-06-20" })).toEqual({
      source: "pause",
    });
    expect(editedSource(undefined, { startsOn: "2027-06-10", endsOn: null })).toEqual({
      source: "manual",
    });
  });
});
