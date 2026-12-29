const plain = (name: string) =>
  name
    .normalize("NFD")
    // Accents, and the apostrophe, which a tablet types curly.
    .replace(/[\u0300-\u036f'\u2019]/g, "")
    .toLowerCase()
    .replace(/[\s-]+/g, " ")
    .trim();

/**
 * Whether two typed names are the same guest's, whatever the case, accents, apostrophes, hyphens or spacing. A phone or
 * email can be shared by two people, so a match on one alone does not say that (#14821).
 */
export function sameGuestName(a: string, b: string): boolean {
  return plain(a) === plain(b);
}
