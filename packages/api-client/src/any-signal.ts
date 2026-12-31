/**
 * `AbortSignal.any`, with a fallback for browsers that lack it (Chrome before 116).
 * The result aborts with the reason of the first source to abort.
 */
export function anySignal(sources: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === "function") return AbortSignal.any(sources);

  const combined = new AbortController();
  for (const source of sources) {
    if (source.aborted) {
      combined.abort(source.reason);
      break;
    }
    // `signal` drops the other sources' listeners once any one has aborted.
    source.addEventListener("abort", () => combined.abort(source.reason), {
      signal: combined.signal,
    });
  }
  return combined.signal;
}
