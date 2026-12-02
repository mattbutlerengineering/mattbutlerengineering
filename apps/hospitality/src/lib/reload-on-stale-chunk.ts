/**
 * A tab opened before a deploy keeps asking for chunk files whose hashed names no longer exist.
 * The static host answers any missing path with `200 text/html`, so the browser reports "Expected
 * a JavaScript-or-Wasm module script but the server responded with a MIME type of text/html" and
 * the route white-screens (#10892). Vite fires `vite:preloadError` for that failure; reloading
 * fetches the fresh HTML and the new hashes.
 *
 * One reload per guard window: if the fresh HTML also points at a missing chunk (a genuinely
 * broken deploy), the second error is left to surface instead of looping.
 */

export const RELOAD_GUARD_KEY = "mbe-hospitality-stale-chunk-reload";
export const RELOAD_GUARD_WINDOW_MS = 30_000;

export interface StaleChunkReloadOptions {
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
  storage?: Pick<Storage, "getItem" | "setItem">;
  reload?: () => void;
  now?: () => number;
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

/** Returns a function that removes the listener. */
export function installStaleChunkReload({
  target = window,
  storage = defaultStorage(),
  reload = () => window.location.reload(),
  now = Date.now,
}: StaleChunkReloadOptions = {}): () => void {
  function onPreloadError(event: Event) {
    const at = now();
    if (reloadedRecently(storage, at) || !recordReload(storage, at)) return;
    event.preventDefault();
    reload();
  }

  target.addEventListener("vite:preloadError", onPreloadError);
  return () => target.removeEventListener("vite:preloadError", onPreloadError);
}
