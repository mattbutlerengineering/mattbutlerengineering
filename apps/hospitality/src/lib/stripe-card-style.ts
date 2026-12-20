import type { Appearance } from "@stripe/stripe-js";

const FALLBACK_TEXT_PRIMARY = "#1a1918";
const FALLBACK_TEXT_SECONDARY = "#6b6660";
const FALLBACK_TEXT_PLACEHOLDER = "#6c6868";
const FALLBACK_SURFACE = "#f8f6f3";
const FALLBACK_BORDER = "#918d87";
const FALLBACK_ACCENT = "#b0841e";
const FALLBACK_ERROR = "#a94134";

const FALLBACK_DARK_TEXT_SECONDARY = "#d4d0ca";
const FALLBACK_DARK_TEXT_PLACEHOLDER = "#b8b3ac";
const FALLBACK_DARK_ERROR = "#f87171";
const FALLBACK_DARK_BORDER = "#78746e";

/** Minimum WCAG 2.1 AA contrast ratio for normal text (labels, placeholders, errors). */
const WCAG_AA_TEXT_CONTRAST = 4.5;
/** Minimum WCAG 2.1 AA contrast ratio for UI input borders. */
const WCAG_AA_UI_CONTRAST = 3.0;
/** Luminance cutoff below which a resolved venue surface is treated as dark. */
const DARK_SURFACE_LUMINANCE = 0.2;

type Rgb = readonly [number, number, number];

/**
 * Normalizes CSS Color Level 4 space-separated `rgb(r g b / a)` / `rgb(r g b)`
 * strings into standard `rgba(r, g, b, a)` / `rgb(r, g, b)` accepted by Stripe Elements.
 */
function normalizeCssColor(color: string): string {
  const modernRgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(
      color
    );
  if (!modernRgb) return color;
  const [, r, g, b, alpha] = modernRgb;
  if (alpha === undefined) return `rgb(${r}, ${g}, ${b})`;
  const normalizedAlpha = alpha.endsWith("%") ? String(Number.parseFloat(alpha) / 100) : alpha;
  return `rgba(${r}, ${g}, ${b}, ${normalizedAlpha})`;
}

/** Parses `#rgb`, `#rrggbb`, `rgb(r, g, b)`, or `rgba(r, g, b, a)` into 0-255 RGB channels. */
function parseCssColorToRgb(color: string): Rgb | null {
  const trimmed = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hex) {
    const digits = hex[1]!;
    if (digits.length === 3) {
      return [
        Number.parseInt(digits[0]! + digits[0]!, 16),
        Number.parseInt(digits[1]! + digits[1]!, 16),
        Number.parseInt(digits[2]! + digits[2]!, 16),
      ];
    }
    return [
      Number.parseInt(digits.slice(0, 2), 16),
      Number.parseInt(digits.slice(2, 4), 16),
      Number.parseInt(digits.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(
    trimmed
  );
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

function relativeLuminance([r, g, b]: Rgb): number {
  const linearize = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [lighter, darker] = la >= lb ? [la, lb] : [lb, la];
  return (lighter + 0.05) / (darker + 0.05);
}

function blendHex(fg: Rgb, bg: Rgb, fgWeight: number): string {
  const mix = (a: number, b: number) => Math.round(a * fgWeight + b * (1 - fgWeight));
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${toHex(mix(fg[0], bg[0]))}${toHex(mix(fg[1], bg[1]))}${toHex(mix(fg[2], bg[2]))}`;
}

/**
 * Ensures `candidate` meets `minRatio` contrast against `bgRgb`. When a dark
 * `VenueThemeScope` overrides `--rialto-surface` + `--rialto-text-primary` without
 * overriding secondary/tertiary/border/error tokens, derives a concrete accessible
 * shade from `fgRgb` + `bgRgb` (or `darkFallback`) so WCAG AA holds inside Stripe's iframe.
 */
function ensureContrastOnDark(
  candidate: string,
  bgRgb: Rgb | null,
  fgRgb: Rgb | null,
  fgWeight: number,
  darkFallback: string,
  minRatio: number
): string {
  if (!bgRgb) return candidate;
  const candidateRgb = parseCssColorToRgb(candidate);
  if (candidateRgb && contrastRatio(candidateRgb, bgRgb) >= minRatio) {
    return candidate;
  }
  if (fgRgb) {
    const blended = blendHex(fgRgb, bgRgb, fgWeight);
    const blendedRgb = parseCssColorToRgb(blended);
    if (blendedRgb && contrastRatio(blendedRgb, bgRgb) >= minRatio) {
      return blended;
    }
  }
  return darkFallback;
}

function readConcreteVar(target: Element | null, varName: string): string | null {
  if (!target) return null;
  const raw = window.getComputedStyle(target).getPropertyValue(varName).trim();
  if (!raw || raw.includes("var(")) return null;
  return normalizeCssColor(raw);
}

/**
 * Resolves a CSS custom property to a concrete color value safe to pass into
 * Stripe's cross-origin Elements iframe (which cannot evaluate host CSS vars).
 * Reads from `el` first (so scoped `VenueThemeScope` overrides win), falling back
 * to `document.documentElement`, then to `fallback`.
 */
export function resolveStripeTextColor(
  varName = "--rialto-text-primary",
  fallback = FALLBACK_TEXT_PRIMARY,
  el?: Element | null
): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }
  const fromEl = el ? readConcreteVar(el, varName) : null;
  if (fromEl) return fromEl;
  const fromRoot = readConcreteVar(document.documentElement, varName);
  return fromRoot ?? fallback;
}

/**
 * Builds Stripe `<Elements>` `appearance` options for `<PaymentElement>` with
 * resolved concrete color values read from `VenueThemeScope` (never raw `var(--rialto-*)`),
 * keeping cards and express wallets legible (WCAG AA >= 4.5:1) across light and dark
 * venue themes (#12870).
 */
export function buildStripeAppearance(el?: Element | null): Appearance {
  const colorText = resolveStripeTextColor("--rialto-text-primary", FALLBACK_TEXT_PRIMARY, el);
  const rawTextSecondary = resolveStripeTextColor(
    "--rialto-text-secondary",
    FALLBACK_TEXT_SECONDARY,
    el
  );
  const rawTextPlaceholder = resolveStripeTextColor(
    "--rialto-text-tertiary",
    FALLBACK_TEXT_PLACEHOLDER,
    el
  );
  const colorBackground = resolveStripeTextColor("--rialto-surface", FALLBACK_SURFACE, el);
  const colorPrimary = resolveStripeTextColor("--rialto-accent", FALLBACK_ACCENT, el);
  const rawDanger = resolveStripeTextColor("--rialto-error", FALLBACK_ERROR, el);
  const rawBorder = resolveStripeTextColor("--rialto-border", FALLBACK_BORDER, el);

  const bgRgb = parseCssColorToRgb(colorBackground);
  const fgRgb = parseCssColorToRgb(colorText);
  const isDarkSurface = bgRgb !== null && relativeLuminance(bgRgb) < DARK_SURFACE_LUMINANCE;

  const colorTextSecondary = isDarkSurface
    ? ensureContrastOnDark(
        rawTextSecondary,
        bgRgb,
        fgRgb,
        0.85,
        FALLBACK_DARK_TEXT_SECONDARY,
        WCAG_AA_TEXT_CONTRAST
      )
    : rawTextSecondary;

  const colorTextPlaceholder = isDarkSurface
    ? ensureContrastOnDark(
        rawTextPlaceholder,
        bgRgb,
        fgRgb,
        0.72,
        FALLBACK_DARK_TEXT_PLACEHOLDER,
        WCAG_AA_TEXT_CONTRAST
      )
    : rawTextPlaceholder;

  const colorDanger = isDarkSurface
    ? ensureContrastOnDark(rawDanger, bgRgb, null, 0, FALLBACK_DARK_ERROR, WCAG_AA_TEXT_CONTRAST)
    : rawDanger;

  const borderColor = isDarkSurface
    ? ensureContrastOnDark(rawBorder, bgRgb, fgRgb, 0.5, FALLBACK_DARK_BORDER, WCAG_AA_UI_CONTRAST)
    : rawBorder;

  return {
    theme: isDarkSurface ? "night" : "stripe",
    variables: {
      colorPrimary,
      colorBackground,
      colorText,
      colorTextSecondary,
      colorTextPlaceholder,
      colorDanger,
      borderRadius: "6px",
      fontSizeBase: "16px",
    },
    rules: {
      ".Input": {
        borderColor,
        backgroundColor: colorBackground,
        color: colorText,
      },
      ".Label": {
        color: colorTextSecondary,
      },
    },
  };
}
