import {
  DARK,
  PAL,
  RAIN_BOTTOM,
  RAIN_TOP,
  SKY_BOTTOM,
  SKY_TOP,
  clamp,
  mix,
  piece,
} from "./night-palette.js";
import { NEON_SPANS, RAIN_SPANS, WALKERS, type Span } from "./night-script.js";

export const norm = (h: number): number => ((((h - 15) % 24) + 24) % 24) + 15;

/** True when the hour falls in any half-open span. */
export const inAny = (h: number, spans: readonly Span[]): boolean =>
  spans.some(([a, b]) => h >= a && h < b);

export interface Placed {
  readonly x: number;
  readonly y: number;
  readonly opacity: number;
}

export interface WalkerFrame {
  readonly opacity: number;
  readonly x: number;
  readonly y: number;
}

/** Everything the clock changes on screen for one hour. */
export interface NightFrame {
  /** The hour, wrapped into 15 to 39. */
  readonly h: number;
  readonly darkness: number;
  readonly raining: boolean;
  readonly neon: boolean;
  readonly vars: Readonly<Record<string, string>>;
  readonly skyTop: string;
  readonly skyBottom: string;
  readonly stars: number;
  readonly birds: number;
  readonly sun: Placed;
  readonly moon: Placed;
  readonly walkers: readonly WalkerFrame[];
  readonly clock: string;
}

function sunAt(h: number): Placed {
  if (h <= 19.2) {
    const p = (h - 15) / 4.2;
    return { x: 960 + 110 * p, y: 150 + 330 * p ** 1.5, opacity: clamp((19.2 - h) / 0.5) };
  }
  if (h >= 29.4 && h <= 31) {
    const p = (h - 29.4) / 1.6;
    return {
      x: 150 + 120 * p,
      y: 480 - 320 * Math.sin((p * Math.PI) / 2),
      opacity: clamp((h - 29.4) / 0.5),
    };
  }
  if (h > 31) {
    const p = (h - 31) / 8;
    return { x: 270 + 690 * p, y: 160 - 40 * Math.sin(p * Math.PI) - 10 * p, opacity: 1 };
  }
  return { x: 150, y: 520, opacity: 0 };
}

function moonAt(h: number): Placed {
  if (h > 19 && h < 29.6) {
    const p = (h - 19) / 10.6;
    return {
      x: 160 + 880 * p,
      y: 300 - 100 * Math.sin(p * Math.PI),
      opacity: clamp(Math.min(h - 19, 29.6 - h) / 0.6),
    };
  }
  return { x: 0, y: 0, opacity: 0 };
}

function walkerAt(h: number, w: (typeof WALKERS)[number]): WalkerFrame {
  if (h < w.a || h > w.b + 0.15) return { opacity: 0, x: w.from, y: 0 };
  const p = clamp((h - w.a) / (w.b - w.a));
  return {
    opacity: clamp((w.b + 0.15 - h) / 0.15),
    x: w.from + (w.to - w.from) * p,
    y: -Math.abs(Math.sin(p * 40)) * 2,
  };
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** "HH:MM" for an hour on the 15 to 39 clock (31 reads 07:00). */
export const clockText = (h: number): string =>
  `${pad(Math.floor(h) % 24)}:${pad(Math.floor((h % 1) * 60 + 1e-6))}`;

/** Pure: the whole look of the street at one hour. */
export function frameAt(hr: number): NightFrame {
  const h = norm(hr);
  const raining = inAny(h, RAIN_SPANS);
  const darkness = clamp(piece(DARK, h) + (raining ? 0.08 : 0));
  const vars: Record<string, string> = {};
  for (const [tone, [day, night]] of Object.entries(PAL)) {
    vars[`--pn-${tone}`] = mix(day, night, darkness);
  }
  const moon = moonAt(h);
  return {
    h,
    darkness,
    raining,
    neon: inAny(h, NEON_SPANS),
    vars,
    skyTop: mix(piece(SKY_TOP, h), RAIN_TOP, raining ? 0.25 : 0),
    skyBottom: mix(piece(SKY_BOTTOM, h), RAIN_BOTTOM, raining ? 0.3 : 0),
    stars: clamp((darkness - 0.5) / 0.3) * (raining ? 0.2 : 1),
    birds: clamp(1 - darkness / 0.3),
    sun: sunAt(h),
    moon,
    walkers: WALKERS.map((w) => walkerAt(h, w)),
    clock: clockText(h),
  };
}
