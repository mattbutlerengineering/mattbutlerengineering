/** Text as a search compares it: lower case, no accents, so "jose" finds "José" (#14570). */
export function searchText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}
