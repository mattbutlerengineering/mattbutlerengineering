/** `text` without accents. Vowel signs of other scripts stay: they are letters, not accents. */
export function withoutAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** `text` as a search compares it: lower case, without accents. */
export function searchText(text: string): string {
  return withoutAccents(text.toLowerCase());
}
