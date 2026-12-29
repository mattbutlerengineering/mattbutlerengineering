const plain = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

/**
 * Whether two typed names are the same guest's, whatever the case, accents or spacing. A phone or
 * email can be shared by two people, so a match on one alone does not say that (#14821).
 */
export function sameGuestName(a: string, b: string): boolean {
  return plain(a) === plain(b);
}
