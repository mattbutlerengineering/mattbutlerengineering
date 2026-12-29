/** Decimals in a currency's minor unit (USD 2, JPY 0), which is what `priceCents` counts in (#14448). */
export function minorDigits(currencyCode: string): number {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode });
  return format.resolvedOptions().maximumFractionDigits ?? 2;
}

/** "14.50" from 1450 in dollars, "1450" in yen: the price as people read it. */
export function priceText(minor: number, currencyCode: string): string {
  const digits = minorDigits(currencyCode);
  return (minor / 10 ** digits).toFixed(digits);
}

/**
 * `value` with each `fooCents` amount also as text under `foo`. In yen the count is the whole
 * price, so a model reading only `depositCents: 5000` can quote ¥50 (#14600).
 */
export function withPriceTexts<T>(value: T, currencyCode: string): T {
  if (Array.isArray(value)) return value.map((v) => withPriceTexts(v, currencyCode)) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, v]) =>
      key.endsWith("Cents") && typeof v === "number"
        ? [
            [key.slice(0, -"Cents".length), priceText(v, currencyCode)],
            [key, v],
          ]
        : [[key, withPriceTexts(v, currencyCode)]]
    )
  ) as T;
}
