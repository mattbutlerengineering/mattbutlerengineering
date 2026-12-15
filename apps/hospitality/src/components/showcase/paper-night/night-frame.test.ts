import { describe, it, expect } from "vitest";
import { mix, piece, clamp } from "./night-palette.js";
import { frameAt, inAny, norm } from "./night-frame.js";
import { HOLD, MOVE, WRAP_MOVE, PAPER_SCENES } from "./night-script.js";
import { initialTimeline, jumpTo, shiftTimeline, stepTimeline } from "./night-timeline.js";

describe("palette helpers", () => {
  it("mixes two hex colours", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#102030", "#102030", 0.7)).toBe("#102030");
  });

  it("interpolates numbers and colours piecewise and clamps at the ends", () => {
    expect(
      piece(
        [
          [0, 0],
          [10, 1],
        ],
        5
      )
    ).toBe(0.5);
    expect(
      piece(
        [
          [0, 0],
          [10, 1],
        ],
        -4
      )
    ).toBe(0);
    expect(
      piece(
        [
          [0, 0],
          [10, 1],
        ],
        99
      )
    ).toBe(1);
    expect(
      piece(
        [
          [0, "#000000"],
          [2, "#ffffff"],
        ],
        1
      )
    ).toBe("#808080");
  });

  it("clamps", () => {
    expect(clamp(2)).toBe(1);
    expect(clamp(-2)).toBe(0);
  });
});

describe("norm and inAny", () => {
  it("wraps any hour into the 15 to 39 window", () => {
    expect(norm(15)).toBe(15);
    expect(norm(39)).toBe(15);
    expect(norm(14)).toBe(38);
    expect(norm(31)).toBe(31);
  });

  it("treats spans as half open", () => {
    expect(inAny(17, [[17, 18]])).toBe(true);
    expect(inAny(18, [[17, 18]])).toBe(false);
    expect(inAny(5, [])).toBe(false);
  });
});

describe("frameAt", () => {
  it("is full day at the briefing and shows the sun, not the moon", () => {
    const f = frameAt(15);
    expect(f.clock).toBe("15:00");
    expect(f.sun.opacity).toBe(1);
    expect(f.moon.opacity).toBe(0);
    expect(f.stars).toBe(0);
    expect(f.raining).toBe(false);
    expect(f.neon).toBe(false);
  });

  it("is night with stars and the moon at 21:00, and raining 20:10 to 22:20", () => {
    const f = frameAt(21);
    expect(f.stars).toBeGreaterThan(0);
    expect(f.moon.opacity).toBe(1);
    expect(f.neon).toBe(true);
    expect(frameAt(20 + 10 / 60).raining).toBe(true);
    expect(frameAt(22.4).raining).toBe(false);
  });

  it("formats the clock past midnight and rolls 39 back to 15:00", () => {
    expect(frameAt(24).clock).toBe("00:00");
    expect(frameAt(31).clock).toBe("07:00");
    expect(frameAt(39).clock).toBe("15:00");
  });

  it("darkens monotonically across dusk", () => {
    const dd = [16, 17, 18, 19, 20].map((h) => frameAt(h).darkness);
    expect([...dd].sort((a, b) => a - b)).toEqual(dd);
  });

  it("emits one palette variable per paper tone", () => {
    const vars = frameAt(15).vars;
    expect(vars["--pn-far"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(Object.keys(vars)).toHaveLength(13);
  });

  it("walks the arriving pair across the pavement and hides them outside their window", () => {
    expect(frameAt(15).walkers[0]?.opacity).toBe(0);
    const mid = frameAt(17.05).walkers[0];
    expect(mid?.opacity).toBeGreaterThan(0);
    expect(mid?.x).toBeGreaterThan(-80);
    expect(mid?.x).toBeLessThan(720);
  });
});

describe("timeline", () => {
  const start = initialTimeline(0);

  it("holds the first scene a little longer, then moves on", () => {
    expect(stepTimeline(start, (HOLD + 1) * 1000, false).phase).toBe("hold");
    const moving = stepTimeline(start, (HOLD + 1.7) * 1000, false);
    expect(moving.phase).toBe("move");
    expect(moving.target).toBe(1);
  });

  it("settles on the target scene after the move", () => {
    let tl = jumpTo(start, 1, 0);
    tl = stepTimeline(tl, MOVE * 1000 + 1, false);
    expect(tl.phase).toBe("hold");
    expect(tl.idx).toBe(1);
    expect(tl.curH).toBe(PAPER_SCENES[1]?.hour);
  });

  it("glides a long jump (over 4 hours) for the longer duration", () => {
    const far = jumpTo(start, 3, 0);
    expect(stepTimeline(far, MOVE * 1000 + 1, false).phase).toBe("move");
    expect(stepTimeline(far, WRAP_MOVE * 1000 + 1, false).phase).toBe("hold");
  });

  it("rolls the morning on into the next afternoon", () => {
    const last = PAPER_SCENES.length - 1;
    let tl = jumpTo({ ...start, idx: last, curH: 31, started: true }, 0, 0);
    expect(tl.toH).toBe(39);
    tl = stepTimeline(tl, WRAP_MOVE * 1000 + 1, false);
    expect(tl.idx).toBe(0);
    expect(tl.curH).toBe(15);
  });

  it("snaps at once when motion is reduced", () => {
    const tl = stepTimeline(jumpTo(start, 5, 0), 50, true);
    expect(tl.phase).toBe("hold");
    expect(tl.idx).toBe(5);
  });

  it("shifting by a pause keeps the hold clock where it was", () => {
    const shifted = shiftTimeline(start, 10_000);
    expect(stepTimeline(shifted, 10_000 + (HOLD + 1) * 1000, false).phase).toBe("hold");
  });

  it("does not mutate the timeline it was given", () => {
    const before = JSON.stringify(start);
    stepTimeline(start, 99_000, false);
    jumpTo(start, 2, 5);
    expect(JSON.stringify(start)).toBe(before);
  });
});
