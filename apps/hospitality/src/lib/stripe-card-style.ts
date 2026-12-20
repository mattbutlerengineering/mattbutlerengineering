const FALLBACK_TEXT_PRIMARY = "#1a1a1a";
const FALLBACK_TEXT_PLACEHOLDER = "#6b7280";
const FALLBACK_ERROR = "#dc2626";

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
 * Stripe's cross-origin CardElement iframe (which cannot evaluate host CSS vars).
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
 * Builds Stripe `<CardElement>` style options with resolved concrete color values
 * so text inside Stripe's iframe stays legible across light and dark venue themes.
 */
export function buildStripeCardElementOptions(el?: Element | null) {
  const color = resolveStripeTextColor("--rialto-text-primary", FALLBACK_TEXT_PRIMARY, el);
  const placeholderColor = resolveStripeTextColor(
    "--rialto-text-tertiary",
    FALLBACK_TEXT_PLACEHOLDER,
    el
  );
  const invalidColor = resolveStripeTextColor("--rialto-error", FALLBACK_ERROR, el);

  return {
    style: {
      base: {
        fontSize: "16px",
        color,
        "::placeholder": { color: placeholderColor },
      },
      invalid: {
        color: invalidColor,
        iconColor: invalidColor,
      },
    },
  };
}
