// Guards the StaffRefusalCode -> en-US `staffRefusal` catalog pairing (#15149).
// The reservations service's `StaffRefusalCode` union
// (services/reservations/src/services/booking-refusal.ts) names every coded
// refusal the hospitality app knows how to word in the staff member's own
// language; `describeApiError`'s `codedRefusal` looks a code up in the en-US
// catalog's `staffRefusal` block with a plain `hasKey` check (not the union
// type itself — the frontend never imports a backend service file). Add a
// value to the union without adding its catalog key and nothing fails:
// `hasKey` returns false, the lookup falls through, and the staff member sees
// the server's raw English sentence again — the exact defect #15149 fixed.
// `pnpm check:i18n-catalogs` only compares the three catalogs to each other,
// never to this union, so it cannot catch that gap.

/**
 * Parses the string-literal members of `export type StaffRefusalCode = | "a" | "b" ...;`
 * out of `booking-refusal.ts` source. Stops at the first top-level `;`, so a
 * later type in the same file is never pulled in. Returns string[] in
 * declaration order; empty if the type is missing (the caller's "non-empty"
 * assertion is what turns that into a loud failure instead of a vacuous pass).
 */
export function parseStaffRefusalCodes(tsSource) {
  const match = /export type StaffRefusalCode =([\s\S]*?);/.exec(tsSource);
  if (!match) return [];
  return [...match[1].matchAll(/"([a-z-]+)"/g)].map(([, code]) => code);
}

/** Keys of the en-US catalog's `staffRefusal` block (parsed catalog JSON in, not a file path). */
export function parseCatalogCodes(catalogJson) {
  return Object.keys(catalogJson.staffRefusal ?? {});
}

/** Union members with no matching catalog key — what `hasKey` would silently fall through on. */
export function findMissingCatalogKeys(unionCodes, catalogCodes) {
  const known = new Set(catalogCodes);
  return unionCodes.filter((code) => !known.has(code));
}
