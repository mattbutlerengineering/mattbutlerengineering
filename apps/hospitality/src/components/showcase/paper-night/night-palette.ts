/**
 * The paper-cut night's colours.
 *
 * ART PALETTE EXCEPTION (documented in apps/hospitality/CLAUDE.md, beside the
 * Konva one): the street is painted with hand-picked paper colours that
 * cross-fade continuously from afternoon to night to morning. A rialto token
 * can only flip between light and dark in one step, so the smooth dusk needs
 * literal colour pairs to mix. This is the ONLY file under `paper-night/` that
 * may contain a hex colour; `paper-night-palette-scope.test.ts` enforces it.
 * Every other file names a colour through `ART` or a `--pn-*` variable.
 * Captions, buttons and everything outside the art stay on `--rialto-*` tokens.
 */

/** Fixed art colours that do not change with the clock. */
export const ART = {
  ink: "#1e1c1a",
  glass: "#2b2724",
  interior: "#2b2723",
  paper: "#efe6d6",
  gold: "#c9a23c",
  umbrellaGold: "#b8902f",
  star: "#f6ecd8",
  sunCore: "#fbe3a8",
  sunDisc: "#fdeec6",
  moon: "#f4ead6",
  moonShade: "#e7dcc4",
  cloudLine: "#d9ccb4",
  bird: "#2b2724",
  windowFar: "#ffd48a",
  windowWarm: "#ffcf80",
  warm: "#f0cc8c",
  lampBulb: "#ffe1a2",
  flame: "#ffd48a",
  shine: "#ffffff",
  notePaper: "#f7f4ee",
  noteBody: "#6b6258",
  rain: "#e8eef5",
  puddle: "#ffcf80",
  puddleSoft: "#ffe1a2",
  neon: "#ff7a59",
  neonOff: "#5c544c",
  cream: "#f7f4ee",
  shadow: "#0c0a08",
  vignette: "#0e0c0a",
  sweep: "#ffd696",
} as const;

/** Gradient stops for the shared SVG defs (the sky stops are rewritten by the clock). */
export const GRADIENTS = {
  skyTop: "#a9c0cf",
  skyBottom: "#f4e6c6",
  sunGlow: ["#fff1cf", "#ffd9a0"],
  moonGlow: ["#fff3dc", "#fff3dc"],
  lamp: ["#ffe2a0", "#ffb85c", "#ffb85c"],
  spill: ["#ffcf80", "#ffcf80"],
  cone: ["#ffdca0", "#ffdca0"],
} as const;

/** CSS custom properties that give the art's CSS its fixed colours. */
export const ART_VARS: Readonly<Record<string, string>> = {
  "--pn-ink": ART.ink,
  "--pn-cream": ART.cream,
  "--pn-gold": ART.gold,
  "--pn-neon": ART.neon,
  "--pn-neon-off": ART.neonOff,
  "--pn-shadow": ART.shadow,
};

type Stop<T> = readonly [number, T];

/** Paper tone: [day colour, night colour]. */
export const PAL = {
  far: ["#d8cfbf", "#343a4b"],
  mid: ["#c7b8a2", "#2c3040"],
  nb: ["#dcc7a6", "#3c3833"],
  nb2: ["#cbad86", "#332f2a"],
  fac: ["#efe6d6", "#4d473f"],
  fac2: ["#ddcfb6", "#3e3832"],
  walk: ["#e8decd", "#4a453e"],
  road: ["#b9ab95", "#2a292b"],
  leaf: ["#8f9a6e", "#394034"],
  leaf2: ["#aab189", "#4a5042"],
  awn1: ["#f4ebda", "#5d5448"],
  awn2: ["#c9a23c", "#6e5c2f"],
  cloud: ["#f3ebdc", "#4a4f62"],
} as const satisfies Record<string, readonly [string, string]>;

/** How dark the paper is by the hour. */
export const DARK: readonly Stop<number>[] = [
  [15, 0],
  [16.5, 0.05],
  [17.5, 0.18],
  [18.6, 0.55],
  [19.6, 0.86],
  [28.8, 0.86],
  [30, 0.42],
  [31, 0.06],
  [39, 0],
];

export const SKY_TOP: readonly Stop<string>[] = [
  [15, "#a9c0cf"],
  [16.5, "#a9b4c4"],
  [17.5, "#7484a6"],
  [18.6, "#3d466a"],
  [19.6, "#1d2232"],
  [23.5, "#15182a"],
  [28.6, "#1a1e2e"],
  [30, "#7e93b4"],
  [31, "#b4c7d7"],
  [39, "#a9c0cf"],
];

export const SKY_BOTTOM: readonly Stop<string>[] = [
  [15, "#f4e6c6"],
  [16.5, "#f6d7a0"],
  [17.5, "#f2b47a"],
  [18.6, "#d98a6e"],
  [19.6, "#3b3d55"],
  [23.5, "#25283a"],
  [28.6, "#2f3450"],
  [30, "#f0c49a"],
  [31, "#f5e6cb"],
  [39, "#f4e6c6"],
];

/** Rain greys the sky towards these. */
export const RAIN_TOP = "#1a1d28";
export const RAIN_BOTTOM = "#2a2d3a";

export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));

const hex = (h: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

/** Linear mix of two `#rrggbb` colours. */
export function mix(a: string, b: string, t: number): string {
  const A = hex(a);
  const B = hex(b);
  return (
    "#" +
    A.map((v, i) =>
      Math.round(v + ((B[i] ?? 0) - v) * t)
        .toString(16)
        .padStart(2, "0")
    ).join("")
  );
}

/** Piecewise-linear value (numbers) or colour (hex strings) between sorted stops. */
export function piece(stops: readonly Stop<number>[], x: number): number;
export function piece(stops: readonly Stop<string>[], x: number): string;
export function piece(stops: readonly Stop<number>[] | readonly Stop<string>[], x: number) {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) throw new Error("piece needs at least one stop");
  if (x <= first[0]) return first[1];
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (!prev || !next || x > next[0]) continue;
    const t = (x - prev[0]) / (next[0] - prev[0]);
    return typeof prev[1] === "number"
      ? prev[1] + ((next[1] as number) - prev[1]) * t
      : mix(prev[1], next[1] as string, t);
  }
  return last[1];
}
