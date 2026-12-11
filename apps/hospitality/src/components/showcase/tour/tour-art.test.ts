import { describe, it, expect } from "vitest";
import { cutEdgePath, scallopPath, seededRandom, STAGE_LIGHT } from "./tour-art.js";
import { STAGES } from "./tour-script.js";

describe("tour art", () => {
  it("seededRandom repeats for one seed and differs across seeds", () => {
    const a = seededRandom("setup:1");
    const b = seededRandom("setup:1");
    const c = seededRandom("hours:1");
    const seqA = [a(), a(), a()];
    expect(seqA).toEqual([b(), b(), b()]);
    expect(seqA).not.toEqual([c(), c(), c()]);
    expect(seqA.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it("cutEdgePath is deterministic and not a straight line", () => {
    const one = cutEdgePath("p", 400, 200, 120);
    expect(cutEdgePath("p", 400, 200, 120)).toBe(one);
    expect(one).toMatch(/^M/);
    expect(one.endsWith("Z")).toBe(true);
    const ys = [...one.matchAll(/L[\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
    expect(new Set(ys).size).toBeGreaterThan(3);
  });

  it("scallopPath is deterministic and uses curves", () => {
    expect(scallopPath("s", 400, 200, 140, 8)).toBe(scallopPath("s", 400, 200, 140, 8));
    expect(scallopPath("s", 400, 200, 140, 8)).toContain("Q");
  });

  it("has one light per stage, each a token-based tint and shadow", () => {
    expect(Object.keys(STAGE_LIGHT)).toEqual(STAGES.map((s) => s.id));
    for (const light of Object.values(STAGE_LIGHT)) {
      expect(light.tint).toMatch(/^var\(--rialto-/);
      expect(light.shadow).toMatch(/^var\(--rialto-/);
    }
  });
});
