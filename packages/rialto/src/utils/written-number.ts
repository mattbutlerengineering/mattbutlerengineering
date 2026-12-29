/** What `Intl` writes round an amount: "$", "CA$", "$ US". A listed code only, so "VIP 1" is a name. */
const CURRENCY = /[A-Z]{0,2}\p{Sc}(?:\s[A-Z]{2}$)?|\b(?:USD|CAD|MXN|AUD|NZD|GBP|EUR|CHF|JPY)\b/u;
/** "1,200" or the French "1 200": groups of three digits after the first one to three. */
const GROUPED = /(?<![\d.,])\d{1,3}(?:[,\u00a0\u202f ]\d{3})+(?!\d)/g;
const DECIMAL_COMMA = /(?<![\d,])(\d+),(\d{1,2})(?![\d,])/g;

/**
 * `text` with its number written the way `Number` reads one: no currency, no separators between
 * thousands, a point for the decimals, a plain minus and plain spaces. "1 200,50 $" is "1200.50".
 */
export function plainNumberText(text: string): string {
  return text
    .replace(CURRENCY, "")
    .trim()
    .replace(/\u2212/g, "-")
    .replace(/^-\s+/, "-")
    .replace(GROUPED, (digits) => digits.replace(/\D/g, ""))
    .replace(DECIMAL_COMMA, "$1.$2")
    .replace(/[\u00a0\u202f]/g, " ");
}
