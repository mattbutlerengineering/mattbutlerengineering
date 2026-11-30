import { describe, expect, it } from "vitest";
import { startPassageScene, toColor } from "./passage-scene";

describe("startPassageScene", () => {
  it("is a safe no-op where WebGL is unavailable (jsdom)", () => {
    const canvas = document.createElement("canvas");
    // The shared test setup stubs a 2d context for every type; real jsdom has none.
    canvas.getContext = (() => null) as unknown as typeof canvas.getContext;
    const scene = startPassageScene(canvas, {
      step: { gate: 1, outcome: "booked" },
      reducedMotion: true,
    });
    expect(() => scene.setStep({ gate: 5, outcome: "refused", refusedAt: 5 })).not.toThrow();
    expect(() => scene.dispose()).not.toThrow();
    expect(() => scene.dispose()).not.toThrow();
  });

  it("reads sRGB tokens as sRGB, not linear (mid grey converts to ~0.214)", () => {
    const color = toColor([0.5, 0.5, 0.5]);
    expect(color.r).toBeCloseTo(0.214, 2);
    expect(toColor([1, 0, 0]).r).toBeCloseTo(1, 5);
  });
});
