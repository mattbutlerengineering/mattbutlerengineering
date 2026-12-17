import { useEffect, useRef } from "react";

/**
 * Marks a Suspense fallback that has no tab stops. Focusing `<main>` while
 * one of these is showing makes the next Tab continue after `<main>`.
 */
export const routeFallbackProps = { "data-route-fallback": "" } as const;

const ROUTE_FALLBACK_SELECTOR = "[data-route-fallback]";
const PAGE_FOCUS_SELECTOR = "[data-page-focus]";

/**
 * Focus `#main-content` once it is connected and its route fallback is gone.
 *
 * ShowcaseLayout stays mounted across component pages. DemoLayout replaces
 * that shell, and its chunk can still be loading when the navigation
 * commits, so `<main>` may not exist yet. Returns a cleanup that drops the
 * observer when the navigation is superseded.
 *
 * `onSettled` runs only when this attempt finishes (focus moved, or a hash
 * claimed the target). A cleanup before that leaves the attempt pending so
 * StrictMode's setup → cleanup → setup replay can arm the observer again.
 */
function focusMainWhenReady(onSettled: () => void): () => void {
  let observer: MutationObserver | null = null;
  let watching: Node | null = null;
  let settled = false;

  const disconnect = (): void => {
    observer?.disconnect();
    observer = null;
    watching = null;
  };

  const finish = (): void => {
    if (settled) return;
    settled = true;
    disconnect();
    onSettled();
  };

  const tryFocus = (): void => {
    if (settled) return;
    if (window.location.hash.length > 0) {
      finish();
      return;
    }
    const main = document.getElementById("main-content");
    if (main === null || !main.isConnected) {
      watch(document.body);
      return;
    }
    if (main.querySelector(ROUTE_FALLBACK_SELECTOR) !== null) {
      watch(main);
      return;
    }
    // The page focuses its own heading (the 404); do not take it back.
    if (main.querySelector(PAGE_FOCUS_SELECTOR) === null) main.focus({ preventScroll: true });
    finish();
  };

  const watch = (node: Node): void => {
    if (watching === node && observer !== null) return;
    observer?.disconnect();
    watching = node;
    observer = new MutationObserver(() => {
      tryFocus();
    });
    observer.observe(node, { childList: true, subtree: true });
  };

  tryFocus();

  return () => {
    if (settled) return;
    settled = true;
    disconnect();
  };
}

/**
 * Move focus to `#main-content` after a client-side navigation the user
 * started (a click, or Back/Forward), once the next page has replaced its
 * fallback.
 *
 * The initial load is left at the document start. Both docs shells used to
 * call `main.focus()` in a mount effect, so a fresh load (and a reload) made
 * `<main tabindex="-1">` the sequential-focus starting point: the first Tab
 * entered the page and Shift+Tab landed at the end of the sidebar, ahead of
 * the skip link. A fresh document's first Tab stop is the skip link; in-app
 * route changes are the case where focus should follow the new page.
 *
 * The hook has to live above both shells. DemoLayout mounts when the user
 * arrives there, so a "skip the first effect" guard inside that component
 * would treat the arrival as the initial load and drop the move.
 */
export function useMainContentFocus(pathname: string, hash: string): void {
  const seenPathRef = useRef<string | null>(null);
  const pendingFocusRef = useRef(false);
  const userNavigatedRef = useRef(false);

  useEffect(() => {
    const mark = (): void => {
      userNavigatedRef.current = true;
    };
    window.addEventListener("click", mark, true);
    window.addEventListener("popstate", mark);
    return () => {
      window.removeEventListener("click", mark, true);
      window.removeEventListener("popstate", mark);
    };
  }, []);

  useEffect(() => {
    const first = seenPathRef.current === null;
    const same = seenPathRef.current === pathname;
    seenPathRef.current = pathname;
    // The first commit is the load or reload. A StrictMode replay of that
    // commit sees the same path and must not be treated as a navigation.
    // A replay of a real navigation also sees the same path, but the attempt
    // is still pending because the first setup's cleanup cancelled the wait.
    if (first) return;

    if (!same) {
      const fromUser = userNavigatedRef.current;
      userNavigatedRef.current = false;
      pendingFocusRef.current = fromUser && hash.length === 0 && window.location.hash.length === 0;
    }

    if (!pendingFocusRef.current) return;
    if (hash.length > 0 || window.location.hash.length > 0) {
      pendingFocusRef.current = false;
      return;
    }

    return focusMainWhenReady(() => {
      pendingFocusRef.current = false;
    });
  }, [pathname, hash]);
}
