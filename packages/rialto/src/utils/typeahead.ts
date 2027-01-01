/**
 * The item a type-ahead `query` moves to, searching from `current` and wrapping around, or -1.
 * `matches` says whether the item at `index` is enabled and its label starts with `prefix`.
 */
export function findTypeaheadMatch(
  query: string,
  current: number,
  count: number,
  matches: (index: number, prefix: string) => boolean
): number {
  const find = (prefix: string, start: number) => {
    for (let n = 0; n < count; n++) {
      const index = (Math.max(start, 0) + n) % count;
      if (matches(index, prefix)) return index;
    }
    return -1;
  };

  // A first letter moves on; more letters keep the current match while it still fits.
  const match = find(query, query.length > 1 ? current : current + 1);
  // Like a native select, one letter repeated steps through its matches.
  const first = query.charAt(0);
  return match < 0 && query === first.repeat(query.length) ? find(first, current + 1) : match;
}
