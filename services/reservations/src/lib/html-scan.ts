/**
 * Reads the few parts of a fetched page Brand Match needs. The page is a stranger's and up to 2 MB
 * long, so every pattern run on it has a bounded repeat: the time taken grows with the page's
 * length, never its square (#14634).
 */

/** Longer tags are data, not links: a real one is a few hundred characters. */
const TAG_RE = /<(?:link|meta)\b[^<>]{0,2000}>/gi;
const MAX_TAGS = 300;

/** The page's `<link>` and `<meta>` tags, in order. */
export function headTags(html: string): string[] {
  const tags: string[] = [];
  for (const m of html.matchAll(TAG_RE)) {
    tags.push(m[0]);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

/** The text of the page's `<style>` blocks. */
export function styleBlocks(html: string): string[] {
  const blocks: string[] = [];
  let start: number | null = null;
  for (const m of html.matchAll(/<style\b|<\/style>/gi)) {
    if (m[0].startsWith("</")) {
      if (start !== null) blocks.push(html.slice(start, m.index));
      start = null;
    } else {
      start ??= m.index;
    }
  }
  return blocks;
}

/** The `&` of a link as HTML writes it (`&amp;`, `&#38;`, `&#038;`), back to a plain `&`. */
export function decodeAmpersands(value: string): string {
  return value.replace(/&(?:amp|#0{0,4}38|#x0{0,4}26);/gi, "&");
}
