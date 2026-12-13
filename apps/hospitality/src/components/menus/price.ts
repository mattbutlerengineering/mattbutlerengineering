import { currencyMinorUnits, majorToMinorUnits } from "../../utils/format.js";

/**
 * "12.50" → 1250 for a 2-decimal currency like USD, "1200" → 1200 for a
 * 0-decimal currency like JPY. Null for anything that is not a non-negative
 * amount with at most `currency`'s minor-unit decimals.
 */
export function parsePriceToCents(text: string, currency: string): number | null {
  const decimals = currencyMinorUnits(currency);
  const fractionGroup = decimals > 0 ? `(?:\\.(\\d{1,${decimals}}))?` : "";
  const match = new RegExp(`^(\\d+)${fractionGroup}$`).exec(text.trim());
  if (!match) return null;
  const [, whole, fraction] = match;
  return majorToMinorUnits(Number(fraction ? `${whole}.${fraction}` : whole), currency);
}

/** Integer minor units → the major-unit text for `currency`. The inverse of {@link parsePriceToCents}. */
export function formatCentsForInput(cents: number, currency: string): string {
  const decimals = currencyMinorUnits(currency);
  return (cents / 10 ** decimals).toFixed(decimals);
}
