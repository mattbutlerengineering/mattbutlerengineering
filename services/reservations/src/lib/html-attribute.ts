/** The `&` of a link as HTML writes it (`&amp;`, `&#38;`, `&#038;`), back to a plain `&`. */
export function decodeAmpersands(value: string): string {
  return value.replace(/&(?:amp|#0*38|#x0*26);/gi, "&");
}
