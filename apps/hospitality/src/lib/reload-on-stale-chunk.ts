/**
 * A tab opened before a deploy keeps asking for chunk files whose hashed names no longer exist.
 * The static host answers any missing path with `200 text/html`, so the browser reports "Expected
 * a JavaScript-or-Wasm module script but the server responded with a MIME type of text/html" and
 * the route white-screens (#10892). Vite fires `vite:preloadError` for that failure; reloading
 * fetches the fresh HTML and the new hashes.
 *
 * A reload alone is not enough when the browser already cached that HTML under the chunk URL as
 * immutable (#11512), so the failed URL and the preloaded assets are refetched first.
 *
 * One reload per guard window: if the fresh HTML also points at a missing chunk (a genuinely
 * broken deploy), the second error is left to surface instead of looping. One stale route fails
 * more than once (its CSS, then its JS), so a page that has already asked for its reload holds the
 * other failures back too (#15439).
 */

export const RELOAD_GUARD_KEY = "mbe-hospitality-stale-chunk-reload";
const RELOAD_GUARD_WINDOW_MS = 30_000;
/** Longest the reload waits for the refetches, so a stalled request cannot hold it. */
const REFETCH_TIMEOUT_MS = 3_000;

export interface StaleChunkReloadOptions {
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
  storage?: Pick<Storage, "getItem" | "setItem">;
  reload?: () => void;
  now?: () => number;
  /** Replaces the HTTP cache entry for `url` with a fresh response. */
  refetch?: (url: string) => Promise<unknown>;
}

function reloadedRecently(storage: StaleChunkReloadOptions["storage"], now: number): boolean {
  if (!storage) return true;
  try {
    const last = Number(storage.getItem(RELOAD_GUARD_KEY));
    return Number.isFinite(last) && last > 0 && now - last < RELOAD_GUARD_WINDOW_MS;
  } catch {
    // Cannot read the guard, so cannot prove a reload is not a loop: leave the error alone.
    return true;
  }
}

/** False when the guard could not be written; reloading then could loop forever. */
function recordReload(storage: StaleChunkReloadOptions["storage"], now: number): boolean {
  if (!storage) return false;
  try {
    storage.setItem(RELOAD_GUARD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

// Reading `window.sessionStorage` itself throws when storage is blocked; no storage reads as
// "cannot prove no loop" below, so the handler stays inert instead of crashing app start.
function defaultStorage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** The failed chunk named in the error, plus the dependencies Vite linked into the page. */
function suspectAssets(event: Event): string[] {
  const message = (event as Event & { payload?: Error }).payload?.message ?? "";
  // Stop at quotes: WebKit wraps the URL as '...js'.
  const failed = /(?:https?:\/\/|\/)[^\s'"]*\/assets\/[^\s'"]+/.exec(message)?.[0];
  const linked = Array.from(
    document.querySelectorAll<HTMLLinkElement>(
      'link[rel="modulepreload"][href*="/assets/"], link[rel="stylesheet"][href*="/assets/"]'
    ),
    (link) => link.href
  );
  return failed ? [failed, ...linked] : linked;
}

/** Returns a function that removes the listener. */
export function installStaleChunkReload({
  target = window,
  storage = defaultStorage(),
  reload = () => window.location.reload(),
  now = Date.now,
  refetch = (url) => fetch(url, { cache: "reload" }),
}: StaleChunkReloadOptions = {}): () => void {
  let reloadAskedAt = -Infinity;

  function onPreloadError(event: Event) {
    const at = now();
    if (at - reloadAskedAt < RELOAD_GUARD_WINDOW_MS) {
      event.preventDefault();
      return;
    }
    if (reloadedRecently(storage, at) || !recordReload(storage, at)) return;
    reloadAskedAt = at;
    event.preventDefault();
    const suspects = suspectAssets(event);
    if (suspects.length === 0) {
      reload();
      return;
    }
    // allSettled: a refetch that fails must not stop the reload.
    const refetched = Promise.allSettled(suspects.map(async (url) => refetch(url)));
    const timedOut = new Promise<void>((resolve) => setTimeout(resolve, REFETCH_TIMEOUT_MS));
    void Promise.race([refetched, timedOut]).then(() => reload());
  }

  target.addEventListener("vite:preloadError", onPreloadError);
  return () => target.removeEventListener("vite:preloadError", onPreloadError);
}
