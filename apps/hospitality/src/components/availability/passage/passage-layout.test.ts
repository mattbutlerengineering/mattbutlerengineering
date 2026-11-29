import { describe, expect, it } from "vitest";
import { GATE_COUNT, MAX_TRAVEL_MS, doorX, tokenTarget, travelMs } from "./passage-layout";

describe("passage layout", () => {
  it("lays eight doorways left to right, evenly spaced", () => {
    expect(GATE_COUNT).toBe(8);
    const xs = Array.from({ length: GATE_COUNT }, (_, i) => doorX(i + 1));
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
    expect(xs[1]! - xs[0]!).toBeCloseTo(xs[7]! - xs[6]!);
  });

  it("stops the token at the doorway of the gate being shown", () => {
    const target = tokenTarget({ gate: 3, outcome: "booked" });
    expect(target.x).toBeCloseTo(doorX(3));
    expect(target.lane).toBe("main");
  });

  it("moves a refused party into the side lane at the deciding gate", () => {
    const target = tokenTarget({ gate: 4, outcome: "refused" });
    expect(target.x).toBeCloseTo(doorX(4));
    expect(target.lane).toBe("refusal");
  });

  it("keeps a refused party in the main lane at the gates it passed", () => {
    expect(tokenTarget({ gate: 2, outcome: "refused", refusedAt: 4 }).lane).toBe("main");
    expect(tokenTarget({ gate: 4, outcome: "refused", refusedAt: 4 }).lane).toBe("refusal");
  });

  it("sends a booked party past gate 8 on the booking path", () => {
    const target = tokenTarget({ gate: GATE_COUNT + 1, outcome: "booked" });
    expect(target.x).toBeGreaterThan(doorX(GATE_COUNT));
    expect(target.lane).toBe("booking");
  });

  it("clamps out-of-range gates", () => {
    expect(tokenTarget({ gate: 0, outcome: "booked" }).x).toBeCloseTo(doorX(1));
    expect(tokenTarget({ gate: 99, outcome: "booked" }).lane).toBe("booking");
  });

  it("travels under 600 ms, and not at all under reduced motion", () => {
    expect(MAX_TRAVEL_MS).toBeLessThan(600);
    expect(travelMs({ reducedMotion: false, distance: 1 })).toBeLessThanOrEqual(MAX_TRAVEL_MS);
    expect(travelMs({ reducedMotion: false, distance: 1 })).toBeGreaterThan(0);
    expect(travelMs({ reducedMotion: true, distance: 5 })).toBe(0);
    expect(travelMs({ reducedMotion: false, distance: 0 })).toBe(0);
  });
});
