/**
 * Papercraft tour script: the five stages of the operator loop and the pure
 * playback transitions. No React, no DOM. Copy lives in the i18n catalogs under
 * `showcase.tour.*`; this file holds the order, the durations and the state
 * changes. See `docs/features/papercraft-tour/architecture.md`.
 */

export type StageId = "setup" | "hours" | "booking" | "visit" | "receipt";

export type StageIndex = 0 | 1 | 2 | 3 | 4;

export interface TourStage {
  readonly id: StageId;
  readonly captionKey: string;
  readonly durationMs: number;
}

/** The whole tour must fit in 30 seconds (PRD). */
export const TOUR_MAX_MS = 30_000;

export const STAGES: readonly TourStage[] = [
  { id: "setup", captionKey: "showcase.tour.stages.setup", durationMs: 6_000 },
  { id: "hours", captionKey: "showcase.tour.stages.hours", durationMs: 6_000 },
  { id: "booking", captionKey: "showcase.tour.stages.booking", durationMs: 6_000 },
  { id: "visit", captionKey: "showcase.tour.stages.visit", durationMs: 6_000 },
  { id: "receipt", captionKey: "showcase.tour.stages.receipt", durationMs: 6_000 },
];

export interface Playback {
  readonly stage: StageIndex;
  /** Bumps on Replay so the stage remounts. */
  readonly run: number;
  readonly userPaused: boolean;
  /** Resting on stage 5. */
  readonly done: boolean;
}

export const TOUR_START: Playback = { stage: 0, run: 0, userPaused: false, done: false };

/** Next stage; on stage 5 the tour is done and rests there. */
export function advance(state: Playback): Playback {
  if (state.done) return state;
  if (state.stage === 4) return { ...state, done: true };
  return { ...state, stage: (state.stage + 1) as StageIndex };
}

/** Pause or play. Nothing to pause once the tour is done. */
export function togglePause(state: Playback): Playback {
  if (state.done) return state;
  return { ...state, userPaused: !state.userPaused };
}

/** Back to stage 1, playing, with a new run so the stage remounts. */
export function replay(state: Playback): Playback {
  return { stage: 0, run: state.run + 1, userPaused: false, done: false };
}
