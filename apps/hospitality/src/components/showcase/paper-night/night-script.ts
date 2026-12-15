/**
 * The paper-cut night's script: which scene sits at which hour, how long the
 * clock holds and moves, and the hour spans that switch things on and off.
 * Pure data; the hours are the artifact's (afternoon 15 to the next 07:00 at 31).
 */

export type Span = readonly [number, number];

/** Matches the feature-section ids and the `showcase.scenes.<id>` catalog keys. */
export type PaperSceneId =
  "hero" | "prep" | "doors" | "rush" | "assistant" | "guest" | "close" | "roadmap" | "morning";

export interface PaperScene {
  readonly id: PaperSceneId;
  readonly hour: number;
}

export const PAPER_SCENES: readonly PaperScene[] = [
  { id: "hero", hour: 15 },
  { id: "prep", hour: 15.5 },
  { id: "doors", hour: 17 },
  { id: "rush", hour: 19.5 },
  { id: "assistant", hour: 20 + 10 / 60 },
  { id: "guest", hour: 21 },
  { id: "close", hour: 23.5 },
  { id: "roadmap", hour: 24 },
  { id: "morning", hour: 31 },
];

/** Seconds the clock rests on a scene, moves to the next, and moves on the wrap into the next afternoon. */
export const HOLD = 4.2;
export const MOVE = 1.7;
export const WRAP_MOVE = 2.4;
/** The first scene rests this much longer on first load, so the pieces can pop in. */
export const FIRST_HOLD_EXTRA = 1.6;
/** Hour the morning rolls on to, so the clock keeps moving forward into the next afternoon. */
export const WRAP_HOUR = 39;

/** Seconds of idle pointer before the parallax drifts on its own. */
export const IDLE_DRIFT_AFTER_MS = 2500;

export const RAIN_SPANS: readonly Span[] = [[20.1, 22.3]];
export const NEON_SPANS: readonly Span[] = [[17, 23.6]];
export const CANDLE_SPANS: readonly Span[] = [[17, 23.55]];
export const UMBRELLA_CLOSED_SPANS: readonly Span[] = [[20.12, 30.8]];

export interface Walker {
  readonly from: number;
  readonly to: number;
  /** Hour the pair starts walking and the hour they arrive. */
  readonly a: number;
  readonly b: number;
}

/** A pair arriving at the doors, and a guest in the rain. */
export const WALKERS: readonly Walker[] = [
  { from: -80, to: 720, a: 16.75, b: 17.35 },
  { from: 1280, to: 770, a: 20.55, b: 21.0 },
];
