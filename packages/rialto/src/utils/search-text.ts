/** `text` as a search compares it: lower case, without accents. */
export function searchText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}
