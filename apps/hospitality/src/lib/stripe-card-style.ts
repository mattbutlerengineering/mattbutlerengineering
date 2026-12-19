const FALLBACK_TEXT_PRIMARY = "#1a1a1a";
const FALLBACK_TEXT_PLACEHOLDER = "#6b7280";
const FALLBACK_ERROR = "#dc2626";

/**
 * Resolves a CSS custom property to a concrete color value safe to pass into
 * Stripe's cross-origin CardElement iframe (which cannot evaluate host CSS vars).
 */
export function resolveStripeTextColor(
  varName = "--rialto-text-primary",
  fallback = FALLBACK_TEXT_PRIMARY,
  el?: Element | null
): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }
  const target = el ?? document.documentElement;
  if (!target) return fallback;
  const raw = window.getComputedStyle(target).getPropertyValue(varName).trim();
  if (!raw || raw.startsWith("var(")) return fallback;
  return raw;
}

/**
 * Builds Stripe `<CardElement>` style options with resolved concrete color values
 * so text inside Stripe's iframe is always readable across themes.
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
