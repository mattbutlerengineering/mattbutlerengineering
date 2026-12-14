/**
 * The nine-scene paper-cut night: copy and a pure clock. A scene holds, then
 * moves to the next; the last scene wraps back to the first. No React here, so
 * the timing is testable without a renderer.
 */

export interface NightScene {
  hour: string;
  label: string;
  headline: string;
  sub: string;
}

export const NIGHT_SCENES: readonly NightScene[] = [
  {
    hour: "15:00",
    label: "Before service",
    headline: "Tonight, handled.",
    sub: "Follow one night of service, from the afternoon briefing to the last table.",
  },
  {
    hour: "15:30",
    label: "Prep",
    headline: "Walk in already knowing the room.",
    sub: "The briefing is waiting before the first cover arrives.",
  },
  {
    hour: "17:00",
    label: "Doors",
    headline: "The sign comes on. The book is already filling.",
    sub: "Guests reserve from your own booking page while you set the room.",
  },
  {
    hour: "19:30",
    label: "The rush",
    headline: "See the whole room on one screen.",
    sub: "Every table against the clock, updated on every host screen as it happens.",
  },
  {
    hour: "20:10",
    label: "The assistant",
    headline: "Say what you need. It does the rest.",
    sub: "The rain starts and the terrace has to close. Tell the assistant in your own words.",
  },
  {
    hour: "21:00",
    label: "The guest",
    headline: "Guests keep you posted without a phone call.",
    sub: "One link lets a guest change the booking, bring their party in, or say they are running late.",
  },
  {
    hour: "23:30",
    label: "Close",
    headline: "The last table leaves. The night adds up.",
    sub: "Covers, table turns and no-shows, counted the moment service ends.",
  },
  {
    hour: "00:00",
    label: "After hours",
    headline: "What we would build next.",
    sub: "Ideas, not features. Each one designed and waiting for the venue that wants it first.",
  },
  {
    hour: "07:00",
    label: "Morning",
    headline: "Tomorrow is already set.",
    sub: "Tell Matt how your venue runs, and see a night like this with your tables and your guests.",
  },
];

export const HOLD_MS = 4200;
export const MOVE_MS = 1700;
export const WRAP_MS = 2400;

const LAST = NIGHT_SCENES.length - 1;
export const CYCLE_MS = NIGHT_SCENES.length * HOLD_MS + LAST * MOVE_MS + WRAP_MS;

export interface NightFrame {
  /** The scene being held, or the one being left while moving. */
  index: number;
  phase: "hold" | "move";
  /** 0 to 1 through the move; 0 while holding. */
  progress: number;
}

/** Where the loop is at `ms` since it started; wraps every CYCLE_MS. */
export function sceneAt(ms: number): NightFrame {
  let t = ms <= 0 ? 0 : ms % CYCLE_MS;
  for (let index = 0; index <= LAST; index++) {
    if (t < HOLD_MS) return { index, phase: "hold", progress: 0 };
    t -= HOLD_MS;
    const move = index === LAST ? WRAP_MS : MOVE_MS;
    if (t < move) return { index, phase: "move", progress: t / move };
    t -= move;
  }
  return { index: 0, phase: "hold", progress: 0 };
}

/** Clock time at which scene `index` starts holding, for a nav jump. */
export function sceneStart(index: number): number {
  const clamped = Math.min(Math.max(index, 0), LAST);
  return clamped * (HOLD_MS + MOVE_MS);
}
