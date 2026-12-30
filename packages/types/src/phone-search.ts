/** Fewer digits than this are part of a number, such as its last four. */
const MIN_WHOLE_PHONE_DIGITS = 7;

/**
 * The typed phone digits as every stored form holds them, or none for too few to mean a phone. A
 * whole number loses its leading zeros: "07700…" is "+447700…" when dialled inside the country, and
 * "0044…" is "+44…" (#14569). Part of a number is matched as typed. Text with a letter or "@" is a
 * name or an email, whose digits are no phone's (#15232).
 */
export function phoneSearchForms(query: string): string[] {
  if (/[\p{L}@]/u.test(query)) return [];
  // "+44 (0)7700…": the bracketed zero is only dialled inside the country, but a phone saved from
  // that text keeps it.
  const forms = [query, query.replace("(0)", "")].map((text) => {
    const digits = text.replace(/\D/g, "");
    return digits.length < MIN_WHOLE_PHONE_DIGITS ? digits : digits.replace(/^0+/, "") || digits;
  });
  return [...new Set(forms)].filter((digits) => digits.length >= 3);
}
