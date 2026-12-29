const PLAIN_DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Parses a typed numeric form field, `NaN` when it isn't a plain decimal. A bare `Number()`
 * also accepts scientific notation ("1e2") and hex literals ("0x10") as valid integers, silently
 * turning a typo into a much larger number with no error shown (the same defect `party-size.ts`
 * fixed for the "Other" party-size field, #14737).
 */
export function parseStrictNumber(raw: string): number {
  const trimmed = raw.trim();
  return PLAIN_DECIMAL.test(trimmed) ? Number(trimmed) : Number.NaN;
}
