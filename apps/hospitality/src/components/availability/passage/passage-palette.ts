/** Colours the Passage paints with, resolved from live Rialto tokens (#10475). */
export type Rgb = readonly [number, number, number];

export interface PassagePalette {
  readonly surface: Rgb;
  /** Neutral structure: doorway posts, the floor lanes. */
  readonly line: Rgb;
  /** Gold: the party token. */
  readonly accent: Rgb;
  /** The booking path. */
  readonly pass: Rgb;
  /** The refusal lane. */
  readonly fail: Rgb;
  readonly isDark: boolean;
}

const HEX_SHORT = /^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/i;
const HEX_FULL = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i;
const RGB_FUNCTION = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i;

/** Parse the spellings Rialto's tokens use; anything else yields `fallback`. */
export function parseCssColor(value: string, fallback: Rgb): Rgb {
  const text = value.trim();
  const short = HEX_SHORT.exec(text);
  if (short) {
    return [1, 2, 3].map((i) => parseInt(`${short[i]}${short[i]}`, 16) / 255) as unknown as Rgb;
  }
  const full = HEX_FULL.exec(text);
  if (full) return [1, 2, 3].map((i) => parseInt(full[i]!, 16) / 255) as unknown as Rgb;
  const rgb = RGB_FUNCTION.exec(text);
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  return fallback;
}

const FALLBACKS = {
  surface: [0.972, 0.965, 0.953],
  line: [0.102, 0.098, 0.094],
  accent: [0.69, 0.518, 0.118],
  pass: [0.369, 0.416, 0.18],
  fail: [0.722, 0.29, 0.235],
} as const satisfies Record<string, Rgb>;

/** Read the tokens off `element` so the cascade (and `data-theme`) applies. */
export function readPassagePalette(element: Element): PassagePalette {
  const computed = getComputedStyle(element);
  const token = (name: string, fallback: Rgb): Rgb =>
    parseCssColor(computed.getPropertyValue(name), fallback);
  return {
    surface: token("--rialto-surface", FALLBACKS.surface),
    line: token("--rialto-text-primary", FALLBACKS.line),
    accent: token("--rialto-accent", FALLBACKS.accent),
    pass: token("--rialto-success", FALLBACKS.pass),
    fail: token("--rialto-error", FALLBACKS.fail),
    isDark: element.closest("[data-theme]")?.getAttribute("data-theme") === "dark",
  };
}
