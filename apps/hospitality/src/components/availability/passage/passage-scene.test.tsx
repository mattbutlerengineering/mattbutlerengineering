import { describe, expect, it } from "vitest";
import { startPassageScene } from "./passage-scene";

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
});
