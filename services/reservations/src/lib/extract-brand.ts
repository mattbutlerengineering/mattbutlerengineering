/**
 * Pure brand extraction (Brand Match): ranked colour, font and logo candidates
 * from a fetched page's HTML and stylesheet text. Never throws on odd input; a
 * page with nothing usable yields empty lists so the UI falls back to manual.
 */

import { decodeAmpersands, headTags, styleBlocks } from "./html-scan.js";

export type ColorSource = "css-variable" | "theme-color" | "frequent";

export interface ColorCandidate {
  hex: string;
  source: ColorSource;
}

export interface BrandCandidates {
  colors: ColorCandidate[];
  fonts: string[];
  logos: string[];
}

/** Only these Google Fonts families may be offered to a venue. */
const FONT_ALLOW_LIST: readonly string[] = [
  "Inter",
  "Lato",
  "Roboto",
  "Open Sans",
  "Montserrat",
  "Poppins",
  "Playfair Display",
  "Lora",
  "Merriweather",
  "Raleway",
  "Nunito",
  "Source Sans 3",
  "DM Sans",
  "DM Serif Display",
  "Cormorant Garamond",
];

const MAX_COLORS = 8;
/** A real site uses a few hundred; past this only the colours already seen are counted. */
const MAX_DISTINCT_COLORS = 5000;
const COLOR_RE = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]{0,64}\)|hsla?\([^)]{0,64}\)/g;
const MAX_VALUE_LENGTH = 200;
/** Markup where a `#` starts no colour: `&#039;` and the `#add` of a link. */
const NOT_COLOR_RE =
  /&#\d{1,8};?|href\s{0,100}[\^$*|~]?=\s{0,100}(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>\]{};]+)/gi;

/** The values given to names such as `--brand-dark` or `.btn--primary:hover`. */
function* brandValues(css: string): Generator<string> {
  let readTo = 0;
  // Each name is read whole and once, so a long run of them costs no more than its length.
  for (const m of css.matchAll(/(?<![\w-])([\w-]+)\s{0,100}:/g)) {
    if (m.index < readTo) continue;
    const name = m[1]!;
    const dashes = name.indexOf("--");
    if (dashes < 0 || !/primary|brand|accent/i.test(name.slice(dashes + 2))) continue;
    const start = m.index + m[0].length;
    const value = /^[^;}]*/.exec(css.slice(start, start + MAX_VALUE_LENGTH))![0];
    readTo = start + value.length;
    yield value;
  }
}

const toHex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, "0");

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
}

function hslToHex(h: number, s: number, l: number): string {
  const normH = ((h % 360) + 360) % 360;
  const cs = Math.max(0, Math.min(1, s));
  const cl = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * cl - 1)) * cs;
  const x = c * (1 - Math.abs(((normH / 60) % 2) - 1));
  const m = cl - c / 2;
  const sector = Math.floor(normH / 60);
  const [r, g, b] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][sector] as [number, number, number];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** Normalises one colour literal to lowercase 6-digit hex, or null. */
function normaliseColor(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (s.startsWith("#")) {
    if (s.length === 4) return `#${s[1]!}${s[1]!}${s[2]!}${s[2]!}${s[3]!}${s[3]!}`;
    return s.length === 7 ? s : null;
  }
  const nums = (s.match(/-?\d+\.?\d*/g) ?? []).map(Number);
  if (s.startsWith("rgb") && nums.length >= 3) {
    if (nums.length >= 4 && nums[3]! <= 0) return null;
    return rgbToHex(nums[0]!, nums[1]!, nums[2]!);
  }
  if (s.startsWith("hsl") && nums.length >= 3) {
    if (nums.length >= 4 && nums[3]! <= 0) return null;
    return hslToHex(nums[0]!, nums[1]! / 100, nums[2]! / 100);
  }
  return null;
}

/** Near-white, near-black and near-grey colours are not brand colours. */
function isNeutral(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return s < 0.25 || l > 0.92 || l < 0.08;
}

function firstColor(text: string): string | null {
  const m = text.match(COLOR_RE);
  return m ? normaliseColor(m[0]) : null;
}

function extractFonts(html: string): string[] {
  const fonts: string[] = [];
  for (const link of headTags(html, "link")) {
    const href = decodeAmpersands(/href\s*=\s*["']([^"']+)["']/i.exec(link)?.[1] ?? "");
    if (!/fonts\.googleapis\.com/i.test(href)) continue;
    for (const m of href.matchAll(/[?&]family=([^&]+)/g)) {
      let families: string;
      try {
        families = decodeURIComponent(m[1]!.replace(/\+/g, " "));
      } catch {
        continue;
      }
      // The older form joins families with "|"; weights follow a ":" in both.
      for (const family of families.split("|")) {
        const name = family.split(":")[0]!;
        if (FONT_ALLOW_LIST.includes(name) && !fonts.includes(name)) fonts.push(name);
      }
    }
  }
  return fonts;
}

function attr(tag: string, name: string): string | undefined {
  for (const m of tag.matchAll(/(?<![\w:-])([\w:-]{1,64})\s{0,100}=\s{0,100}["']([^"']*)["']/g)) {
    if (m[1]!.toLowerCase() === name) return decodeAmpersands(m[2]!);
  }
  return undefined;
}

function extractLogos(html: string, baseUrl?: string): string[] {
  const byKind: Record<"icon" | "touch" | "og", string[]> = { icon: [], touch: [], og: [] };
  const resolve = (href: string): string | null => {
    try {
      const u = baseUrl ? new URL(href, baseUrl) : new URL(href);
      return u.protocol === "https:" ? u.href : null;
    } catch {
      return null;
    }
  };
  for (const tag of [...headTags(html, "link"), ...headTags(html, "meta")]) {
    const rel = attr(tag, "rel")?.toLowerCase();
    const prop = attr(tag, "property")?.toLowerCase();
    let kind: keyof typeof byKind | null = null;
    let url: string | undefined;
    if (rel === "apple-touch-icon") [kind, url] = ["touch", attr(tag, "href")];
    else if (rel === "icon" || rel === "shortcut icon") [kind, url] = ["icon", attr(tag, "href")];
    else if (prop === "og:image") [kind, url] = ["og", attr(tag, "content")];
    const resolved = kind && url ? resolve(url) : null;
    if (kind && resolved && !byKind[kind].includes(resolved)) byKind[kind].push(resolved);
  }
  return [...byKind.icon, ...byKind.touch, ...byKind.og];
}

export function extractBrand(
  html: string,
  cssTexts: readonly string[],
  baseUrl?: string
): BrandCandidates {
  const seen = new Set<string>();
  const ranked: ColorCandidate[] = [];
  const add = (hex: string | null, source: ColorSource) => {
    if (hex && ranked.length < MAX_COLORS && !seen.has(hex)) {
      seen.add(hex);
      ranked.push({ hex, source });
    }
  };

  const css = [...cssTexts, ...styleBlocks(html)].join("\n");
  for (const value of brandValues(css)) add(firstColor(value), "css-variable");

  const theme = headTags(html, "meta").find(
    (t) => attr(t, "name")?.toLowerCase() === "theme-color"
  );
  add(theme ? normaliseColor(attr(theme, "content") ?? "") : null, "theme-color");

  const counts = new Map<string, number>();
  const counted = `${css}\n${html}`.replace(NOT_COLOR_RE, " ");
  for (const m of counted.matchAll(COLOR_RE)) {
    const hex = normaliseColor(m[0]);
    if (!hex) continue;
    const count = counts.get(hex);
    if (count !== undefined) counts.set(hex, count + 1);
    else if (counts.size < MAX_DISTINCT_COLORS) counts.set(hex, 1);
  }
  const byCount = [...counts].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  for (const hex of byCount.filter((h) => !isNeutral(h))) add(hex, "frequent");
  for (const hex of byCount.filter(isNeutral)) add(hex, "frequent");

  return {
    colors: ranked,
    fonts: extractFonts(html),
    logos: extractLogos(html, baseUrl),
  };
}
