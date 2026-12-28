/**
 * Reads the few parts of a fetched page Brand Match needs. The page is a stranger's and up to 2 MB
 * long, so every pattern run on it has a bounded repeat: the time taken grows with the page's
 * length, never its square (#14634).
 */

/** Longer tags are data, not links: a real one is a few hundred characters. */
const MAX_TAG_LENGTH = 2000;
const MAX_TAGS = 300;

/** The page's first `<link>` or `<meta>` tags, in order. */
export function headTags(html: string, kind: "link" | "meta"): string[] {
  const tags: string[] = [];
  const opening = kind === "link" ? /<link\b/gi : /<meta\b/gi;
  while (tags.length < MAX_TAGS) {
    const start = opening.exec(html)?.index;
    if (start === undefined) break;
    const end = html.indexOf(">", start);
    if (end < 0) break;
    // Carry on after this tag, so no part of the page is read twice.
    opening.lastIndex = end;
    if (end - start < MAX_TAG_LENGTH) tags.push(html.slice(start, end + 1));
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
