/**
 * User-perceived length of `value`, in Unicode grapheme clusters (UAX #29).
 *
 * `String.prototype.length` counts UTF-16 code units, so one emoji (`😀`) is 2
 * and a ZWJ sequence (`👨‍👩‍👧`) is 8. Character counters, their screen-reader
 * announcements, and over-limit checks use this count instead.
 *
 * `Intl.Segmenter` is the accurate path. When it is missing, the fallback is
 * Unicode code points: a lone emoji still counts as one, and a ZWJ sequence
 * counts as its separate code points.
 */
let cachedSegmenter: Intl.Segmenter | undefined;

function graphemeSegmenter(): Intl.Segmenter | null {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") {
    return null;
  }
  cachedSegmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return cachedSegmenter;
}

export function countGraphemes(value: string): number {
  const segmenter = graphemeSegmenter();
  if (!segmenter) return Array.from(value).length;

  let count = 0;
  for (const _segment of segmenter.segment(value)) count += 1;
  return count;
}
