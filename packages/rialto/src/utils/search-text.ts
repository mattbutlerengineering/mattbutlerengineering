/** `text` with its accents and other combining marks removed. */
export function withoutAccents(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

/** `text` as a search compares it: lower case, without accents. */
export function searchText(text: string): string {
  return withoutAccents(text.toLowerCase());
}
