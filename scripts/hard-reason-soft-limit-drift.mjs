// Guards the HardReason/SoftLimit -> en-US `newReservation.check` catalog
// pairing (#15138). `packages/availability/src/slots.ts` exports `HardReason`
// and `SoftLimit`, the codes a booking refusal carries; the hospitality app's
// `codedRefusal` (apps/hospitality/src/lib/describe-api-error.ts) looks each
// one up in the en-US catalog's `newReservation.check.reason` / `.limit`
// blocks with a plain `hasKey` check (not the union types themselves — the
// frontend never imports a backend package's internal literals by type). Add
// a value to either union without adding its catalog key and nothing fails:
// `hasKey` returns false, the lookup falls through, and staff see no reason
// (or the raw English `detail`) for the new value — the exact defect #15138
// fixed for `HardReason` (the `newReservation.check.reason` block did not
// exist at all before that PR). `pnpm check:i18n-catalogs` only compares the
// three locale catalogs to each other, never to these unions, so it cannot
// catch that gap.

/**
 * Parses the string-literal members of a multi-line
 * `export type <name> =\n  | "a"\n  | "b";` union out of TS source. Stops at
 * the first top-level `;` after the type's own `=`, so a later type in the
 * same file is never pulled in. Returns `[]` if the type is missing (the
 * caller's "non-empty" assertion is what turns that into a loud failure
 * instead of a vacuous pass).
 */
function parseUnion(tsSource, typeName) {
  const match = new RegExp(`export type ${typeName} =([\\s\\S]*?);`).exec(tsSource);
  if (!match) return [];
  return [...match[1].matchAll(/"([a-z_-]+)"/g)].map(([, code]) => code);
}

/** `export type HardReason = | "a" | "b" ...;` (multi-line form). */
export function parseHardReasons(tsSource) {
  return parseUnion(tsSource, "HardReason");
}

/** `export type SoftLimit = "a" | "b" | "c";` (single-line form). */
export function parseSoftLimits(tsSource) {
  return parseUnion(tsSource, "SoftLimit");
}

/** Keys of the en-US catalog's `newReservation.check.reason` block. */
export function parseCatalogReasonKeys(catalogJson) {
  return Object.keys(catalogJson.newReservation?.check?.reason ?? {});
}

/** Keys of the en-US catalog's `newReservation.check.limit` block. */
export function parseCatalogLimitKeys(catalogJson) {
  return Object.keys(catalogJson.newReservation?.check?.limit ?? {});
}

/** Union members with no matching catalog key — what `hasKey` would silently fall through on. */
export function findMissingKeys(unionCodes, catalogCodes) {
  const known = new Set(catalogCodes);
  return unionCodes.filter((code) => !known.has(code));
}
