import { norm } from "./night-frame.js";
import {
  FIRST_HOLD_EXTRA,
  HOLD,
  MOVE,
  PAPER_SCENES,
  WRAP_HOUR,
  WRAP_MOVE,
} from "./night-script.js";
import { clamp } from "./night-palette.js";

/**
 * The night's own clock: rest on a scene, glide to the next, repeat. Pure
 * state transitions over a millisecond timestamp, so the rAF loop only has to
 * feed it `performance.now()` and paint the result.
 */
export interface Timeline {
  /** Scene the clock last settled on. */
  readonly idx: number;
  readonly phase: "hold" | "move";
  /** Millisecond timestamp the current phase began. */
  readonly t0: number;
  readonly fromH: number;
  readonly toH: number;
  readonly curH: number;
  /** Scene the current move is heading to. */
  readonly target: number;
  /** False until the first scene has settled once. */
  readonly started: boolean;
}

const ease = (p: number): number => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

export function initialTimeline(now: number): Timeline {
  const first = PAPER_SCENES[0]?.hour ?? 15;
  return {
    idx: 0,
    phase: "hold",
    t0: now,
    fromH: first,
    toH: first,
    curH: first,
    target: 0,
    started: false,
  };
}

/** Begin gliding to scene `to`. Morning rolls on into the next afternoon rather than rewinding. */
export function jumpTo(tl: Timeline, to: number, now: number): Timeline {
  const wraps = to === 0 && tl.idx === PAPER_SCENES.length - 1;
  return {
    ...tl,
    target: to,
    fromH: tl.curH,
    toH: wraps ? WRAP_HOUR : (PAPER_SCENES[to]?.hour ?? tl.curH),
    phase: "move",
    t0: now,
  };
}

/** Push the phase start forward, so time spent paused or off screen does not count. */
export function shiftTimeline(tl: Timeline, ms: number): Timeline {
  return { ...tl, t0: tl.t0 + ms };
}

/** Advance to `now`. With reduced motion a move completes at once. */
export function stepTimeline(tl: Timeline, now: number, reduced: boolean): Timeline {
  const dt = (now - tl.t0) / 1000;
  if (tl.phase === "hold") {
    const rest = HOLD + (tl.idx === 0 && !tl.started ? FIRST_HOLD_EXTRA : 0);
    return dt > rest ? jumpTo(tl, (tl.idx + 1) % PAPER_SCENES.length, now) : tl;
  }
  const length = reduced ? 0.01 : tl.toH - tl.fromH > 4 ? WRAP_MOVE : MOVE;
  const p = clamp(dt / length);
  if (p < 1) return { ...tl, curH: tl.fromH + (tl.toH - tl.fromH) * ease(p) };
  return { ...tl, curH: norm(tl.toH), idx: tl.target, phase: "hold", t0: now, started: true };
}
