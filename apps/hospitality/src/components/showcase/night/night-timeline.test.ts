import { describe, it, expect } from "vitest";
import { NIGHT_SCENES } from "./night-timeline.js";

describe("night timeline", () => {
  it("has the nine scenes in order with hour, label, headline and sub", () => {
    expect(NIGHT_SCENES.map((s) => s.hour)).toEqual([
      "15:00",
      "15:30",
      "17:00",
      "19:30",
      "20:10",
      "21:00",
      "23:30",
      "00:00",
      "07:00",
    ]);
    for (const s of NIGHT_SCENES) {
      expect(s.label && s.headline && s.sub).toBeTruthy();
    }
  });

  it("gives every scene a unique anchor id", () => {
    const ids = NIGHT_SCENES.map((s) => s.id);
    expect(new Set(ids).size).toBe(9);
    expect(ids[1]).toBe("prep");
  });
});
