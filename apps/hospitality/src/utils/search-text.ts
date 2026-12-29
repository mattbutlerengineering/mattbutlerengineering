/** Text as a search compares it: lower case, no accents, so "jose" finds "José" (#14570). */
export function searchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * The row called `typed`, whatever the case. Only when none is, one whose name differs just by its
 * accents, so "Dejeuner" means "Déjeuner" unless both are there (#14766).
 */
export function findByName<T extends { readonly name: string }>(
  rows: readonly T[],
  typed: string
): T | undefined {
  const cased = (text: string) => text.trim().normalize("NFC").toLowerCase();
  const plain = (text: string) => searchText(text.trim());
  return (
    rows.find((row) => cased(row.name) === cased(typed)) ??
    rows.find((row) => plain(row.name) === plain(typed))
  );
}
