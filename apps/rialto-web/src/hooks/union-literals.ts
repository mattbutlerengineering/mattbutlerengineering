/**
 * Quoted string-literal members of a manifest prop type, in the order the
 * props table prints them. Non-literals such as `undefined` are skipped.
 */
export function unionLiterals(type: string): string[] {
  return [...type.matchAll(/"([^"]+)"/g)].flatMap((match) => (match[1] ? [match[1]] : []));
}

/** Select options for a documented string-literal union. */
export function unionSelectOptions(type: string): { value: string; label: string }[] {
  return unionLiterals(type).map((value) => ({ value, label: value }));
}
