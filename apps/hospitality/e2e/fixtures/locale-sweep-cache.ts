/** Calls `build` once per distinct key; later calls with the same key reuse the first result. */
export function memoizeBy<Args extends unknown[], T>(
  build: (...args: Args) => T,
  key: (...args: Args) => string
): (...args: Args) => T {
  const cache = new Map<string, T>();
  return (...args) => {
    const k = key(...args);
    if (!cache.has(k)) cache.set(k, build(...args));
    return cache.get(k) as T;
  };
}

/** Calls `build` once per distinct object reference; later calls with the same reference reuse it. */
export function memoizeByRef<K extends object, T>(build: (key: K) => T): (key: K) => T {
  const cache = new WeakMap<K, T>();
  return (key) => {
    if (!cache.has(key)) cache.set(key, build(key));
    return cache.get(key) as T;
  };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replaces each typed value (whole, on letter/number boundaries, longest first) with a token.
 * The sort and the boundary regexes are built once, then reused for every visible string.
 */
export function typedValueMasker(
  userData: readonly string[]
): (text: string, token: string) => string {
  const boundaries = [...userData]
    .sort((a, b) => b.length - a.length)
    .map(
      (value) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, "gu")
    );
  return (text, token) => boundaries.reduce((rest, re) => rest.replace(re, token), text);
}
