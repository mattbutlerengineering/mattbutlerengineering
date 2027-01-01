import { slugify } from "@mbe/types";

/** The URL slug suggested from a venue name. */
export const generateSlug = slugify;

/** A nearby slug to offer when `slug` is taken: bumps a trailing `-N`, else appends `-2`. */
export function suggestAlternativeSlug(slug: string): string {
  const match = /^(.*)-(\d+)$/.exec(slug);
  return match ? `${match[1]}-${Number(match[2]) + 1}` : `${slug}-2`;
}
