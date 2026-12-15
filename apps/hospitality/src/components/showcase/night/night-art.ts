/**
 * What the paper street shows at each step of the night. A pure table, so the
 * art can be tested without a DOM. Steps 0 to 2 (before service, prep, doors)
 * are drawn; later steps return null until their slices add them.
 */

export type SunPosition = "high" | "low" | "set";

export interface NightArtState {
  readonly sun: SunPosition;
  /** The window sign and the street lights are on. */
  readonly signLit: boolean;
  /** 0 to 1: how much of the booking book is written in. */
  readonly bookFill: number;
}

/** Lines in the booking book when it is full. Even, so a half page is a whole number. */
export const BOOK_ROWS = 6;

const STATES: readonly NightArtState[] = [
  { sun: "high", signLit: false, bookFill: 0 },
  { sun: "high", signLit: false, bookFill: 0 },
  { sun: "low", signLit: true, bookFill: 1 },
];

export function nightArtState(sceneIndex: number): NightArtState | null {
  return STATES[sceneIndex] ?? null;
}
