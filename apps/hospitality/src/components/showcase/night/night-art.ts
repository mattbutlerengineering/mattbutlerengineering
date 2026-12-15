/**
 * What the paper street shows at each step of the night. A pure table, so the
 * art can be tested without a DOM. One entry per step, from before service to
 * the morning after; an index past the last step returns null.
 */

export type SunPosition = "high" | "low" | "set" | "rise";

export interface NightArtState {
  readonly sun: SunPosition;
  /** The window sign and the street lights are on. */
  readonly signLit: boolean;
  /** 0 to 1: how much of the booking book is written in. */
  readonly bookFill: number;
  /** The rain has started. */
  readonly rain: boolean;
  /** The terrace is closed off for the night. */
  readonly terraceBlocked: boolean;
  /** 0 to 1: how many of the dining room's tables are seated. */
  readonly tableFill: number;
  /** The moon is up. */
  readonly moon: boolean;
  /** The stars are out. */
  readonly stars: boolean;
  /** The note card over the street, if any. */
  readonly note: "terrace" | "late" | "numbers" | null;
}

/** Tables in the dining room when it is full. */
export const TABLE_COUNT = 4;

/** Lines in the booking book when it is full. Even, so a half page is a whole number. */
export const BOOK_ROWS = 6;

/** Stars in the sky after hours. */
export const STAR_COUNT = 9;

const CALM = {
  rain: false,
  terraceBlocked: false,
  tableFill: 0,
  moon: false,
  stars: false,
  note: null,
} as const;
const NIGHT = { sun: "set", signLit: true, bookFill: 1, tableFill: 1 } as const;

const STATES: readonly NightArtState[] = [
  { ...CALM, sun: "high", signLit: false, bookFill: 0 },
  { ...CALM, sun: "high", signLit: false, bookFill: 0 },
  { ...CALM, sun: "low", signLit: true, bookFill: 1 },
  { ...CALM, ...NIGHT },
  { ...NIGHT, moon: false, stars: false, rain: true, terraceBlocked: true, note: "terrace" },
  { ...NIGHT, moon: false, stars: false, rain: true, terraceBlocked: true, note: "late" },
  { ...CALM, ...NIGHT, note: "numbers" },
  { ...CALM, ...NIGHT, signLit: false, tableFill: 0, moon: true, stars: true },
  { ...CALM, sun: "rise", signLit: false, bookFill: 1 },
];

export function nightArtState(sceneIndex: number): NightArtState | null {
  return STATES[sceneIndex] ?? null;
}
