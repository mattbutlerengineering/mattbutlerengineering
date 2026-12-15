import { describe, it, expect } from "vitest";
import {
  NIGHT_SCENES,
  HOLD_MS,
  MOVE_MS,
  WRAP_MS,
  CYCLE_MS,
  sceneAt,
  sceneStart,
} from "./night-timeline.js";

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

  it("uses hold 4.2s, move 1.7s, wrap 2.4s", () => {
    expect([HOLD_MS, MOVE_MS, WRAP_MS]).toEqual([4200, 1700, 2400]);
    expect(CYCLE_MS).toBe(9 * HOLD_MS + 8 * MOVE_MS + WRAP_MS);
  });

  it("holds scene 0 at t=0, then moves toward scene 1", () => {
    expect(sceneAt(0)).toEqual({ index: 0, phase: "hold", progress: 0 });
    expect(sceneAt(HOLD_MS - 1).index).toBe(0);
    const mid = sceneAt(HOLD_MS + MOVE_MS / 2);
    expect(mid.phase).toBe("move");
    expect(mid.index).toBe(0);
    expect(mid.progress).toBeCloseTo(0.5);
    expect(sceneAt(HOLD_MS + MOVE_MS)).toEqual({ index: 1, phase: "hold", progress: 0 });
  });

  it("shows the last scene, then wraps back to the first", () => {
    const last = sceneStart(8);
    expect(sceneAt(last).index).toBe(8);
    const wrap = sceneAt(last + HOLD_MS + WRAP_MS / 2);
    expect(wrap).toMatchObject({ index: 8, phase: "move" });
    expect(wrap.progress).toBeCloseTo(0.5);
    expect(sceneAt(CYCLE_MS)).toEqual({ index: 0, phase: "hold", progress: 0 });
    expect(sceneAt(CYCLE_MS + HOLD_MS + MOVE_MS)).toMatchObject({ index: 1, phase: "hold" });
  });

  it("jumps: sceneStart lands on that scene's hold", () => {
    for (let i = 0; i < NIGHT_SCENES.length; i++) {
      expect(sceneAt(sceneStart(i))).toEqual({ index: i, phase: "hold", progress: 0 });
    }
  });

  it("clamps negative time to the first scene", () => {
    expect(sceneAt(-50).index).toBe(0);
  });
});
