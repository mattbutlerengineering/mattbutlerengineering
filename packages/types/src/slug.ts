/**
 * "chefs-late-night" from "Chef's Late Night": lowercase, without accents or apostrophes, each run
 * of anything else one hyphen. Empty when no letter or digit is left.
 */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
