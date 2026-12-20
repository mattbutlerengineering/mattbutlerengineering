import type { Appearance } from "@stripe/stripe-js";

const FALLBACK_TEXT_PRIMARY = "#1a1918";
const FALLBACK_TEXT_SECONDARY = "#6b6660";
const FALLBACK_TEXT_PLACEHOLDER = "#6c6868";
const FALLBACK_SURFACE = "#f8f6f3";
const FALLBACK_BORDER = "#918d87";
const FALLBACK_ACCENT = "#b0841e";
const FALLBACK_ERROR = "#a94134";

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
 * keeping cards and express wallets legible across light and dark venue themes (#12870).
 */
export function buildStripeAppearance(el?: Element | null): Appearance {
  const colorText = resolveStripeTextColor("--rialto-text-primary", FALLBACK_TEXT_PRIMARY, el);
  const colorTextSecondary = resolveStripeTextColor(
    "--rialto-text-secondary",
    FALLBACK_TEXT_SECONDARY,
    el
  );
  const colorTextPlaceholder = resolveStripeTextColor(
    "--rialto-text-tertiary",
    FALLBACK_TEXT_PLACEHOLDER,
    el
  );
  const colorBackground = resolveStripeTextColor("--rialto-surface", FALLBACK_SURFACE, el);
  const colorPrimary = resolveStripeTextColor("--rialto-accent", FALLBACK_ACCENT, el);
  const colorDanger = resolveStripeTextColor("--rialto-error", FALLBACK_ERROR, el);
  const borderColor = resolveStripeTextColor("--rialto-border", FALLBACK_BORDER, el);

  return {
    theme: "stripe",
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
