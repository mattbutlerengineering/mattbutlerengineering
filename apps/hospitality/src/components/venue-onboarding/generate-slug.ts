/**
 * Generate a URL-safe slug from a venue name.
 * Lowercase, replace spaces/special chars with hyphens, collapse multiples, trim edges.
 */
export function generateSlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A nearby slug to offer when `slug` is taken: bumps a trailing `-N`, else appends `-2`. */
export function suggestAlternativeSlug(slug: string): string {
  const match = /^(.*)-(\d+)$/.exec(slug);
  return match ? `${match[1]}-${Number(match[2]) + 1}` : `${slug}-2`;
}
