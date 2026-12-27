import { currencyMinorUnits } from "../../utils/format.js";
import { parsePriceToCents } from "../menus/price.js";

/** "1,500" or "1 500", with an optional decimal part after either mark. */
const GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$|^\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?$/;

/**
 * An amount typed by hand, in any of the app's locales, to integer minor units. A comma or space
 * before three digits groups thousands; a comma before one or two is the decimal mark ("95,50").
 * Null for anything else: this money goes to a guest, so an unclear amount is never guessed.
 */
export function parseAmountToCents(text: string, currency: string): number | null {
  const trimmed = text.trim();
  const plain = GROUPED.test(trimmed) ? trimmed.replace(/,(?=\d{3})|\s/g, "") : trimmed;
  return parsePriceToCents(plain.replace(",", "."), currency);
}

/** Minor units as the owner would type them: no decimals on a whole amount. */
export function centsToAmount(cents: number | null | undefined, currency: string): string {
  if (cents === null || cents === undefined) return "";
  const decimals = currencyMinorUnits(currency);
  const unit = 10 ** decimals;
  return (cents / unit).toFixed(cents % unit === 0 ? 0 : decimals);
}
