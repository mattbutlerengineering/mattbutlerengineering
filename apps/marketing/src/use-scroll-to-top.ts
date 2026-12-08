import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

/**
 * Identity of the session-history entry that should own the saved offset.
 *
 * React Router's location key is enough for navigations it creates. A native
 * fragment (`#main-content`) is not one of those: its history state has no
 * key, so the router reports `"default"`, the same key as the first entry.
 * The live URL and history index keep those two entries from sharing a slot.
 *
 * MemoryRouter never writes `history.state` or `window.location`, so tests
 * fall through to the React key alone.
 */
function scrollEntryId(reactKey: string): string {
  const state = window.history.state as { key?: unknown; idx?: unknown } | null;
  const stateKey = state !== null && typeof state.key === "string" ? state.key : null;
  const key = stateKey ?? reactKey;
  const idx = state !== null && typeof state.idx === "number" ? String(state.idx) : "";
  return `${key}:${idx}:${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/**
 * Window scroll for client-side navigations.
 *
 * Marketing scrolls the document. React Router keeps the current offset
 * across a `<Link>` click, so a story opened from a scrolled `/shipped` list
 * would paint mid-page. Push and replace jump to the top before paint.
 *
 * The jump is `behavior: "instant"`. `<html>` sets `scroll-behavior: smooth`,
 * which a bare `scrollTo(0, 0)` inherits — including when the visitor prefers
 * reduced motion, because that query does not by itself override
 * `scroll-behavior`. Chrome also uses that smooth behavior for history
 * restoration, so Back painted the list at the top (the story had been
 * scrolled there) and glided to the old offset. Back and Forward therefore
 * reapply the offset saved for that history entry, instantly, and once more
 * on the next frame in case the browser's own restoration starts late.
 *
 * Offsets are saved from scroll events and from the click that starts a
 * navigation. A `popstate` freezes those saves so a clamp against the short
 * story document cannot replace the stored offset. The layout effect for that
 * pop can run before the freeze listener, which would leave saving off; the
 * freeze therefore releases on the next microtask, and immediately when the
 * effect has no restore to apply.
 *
 * Hash targets (`#main-content`, other anchors) are left to the browser.
 * The first load in a tab is left alone so a reload can restore its offset.
 */
export function useScrollToTop(): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  const positionsRef = useRef(new Map<string, number>());
  const reactKeyRef = useRef<string | null>(null);
  const entryIdRef = useRef<string | null>(null);
  const ignoreScrollRef = useRef(false);
  const restoreRef = useRef<{ id: string; top: number } | null>(null);

  useEffect(() => {
    const save = () => {
      if (ignoreScrollRef.current) return;
      const reactKey = reactKeyRef.current;
      if (reactKey === null) return;
      positionsRef.current.set(scrollEntryId(reactKey), window.scrollY);
    };
    const freeze = () => {
      ignoreScrollRef.current = true;
      // The router's popstate listener can flush this hook's layout effect
      // before a capture listener runs, so a release inside the effect is
      // undone by the freeze. Drop it after this turn. Paths with no
      // restore job also release inside the effect, which covers the
      // opposite order.
      queueMicrotask(() => {
        ignoreScrollRef.current = false;
      });
    };
    window.addEventListener("scroll", save, { passive: true });
    window.addEventListener("click", save, true);
    window.addEventListener("popstate", freeze, true);
    return () => {
      window.removeEventListener("scroll", save);
      window.removeEventListener("click", save, true);
      window.removeEventListener("popstate", freeze, true);
    };
  }, []);

  useLayoutEffect(() => {
    const nextKey = location.key;
    const nextId = scrollEntryId(nextKey);
    const previousId = entryIdRef.current;

    if (previousId !== null && previousId !== nextId && location.hash.length === 0) {
      if (navigationType === "POP") {
        const stored = positionsRef.current.get(nextId);
        restoreRef.current = stored === undefined ? null : { id: nextId, top: stored };
      } else {
        restoreRef.current = { id: nextId, top: 0 };
      }
    }

    reactKeyRef.current = nextKey;
    entryIdRef.current = nextId;

    if (location.hash.length > 0) {
      ignoreScrollRef.current = false;
      restoreRef.current = null;
      return;
    }

    const job = restoreRef.current;
    if (job === null || job.id !== nextId) {
      ignoreScrollRef.current = false;
      return;
    }

    const apply = () => {
      ignoreScrollRef.current = true;
      window.scrollTo({ top: job.top, left: 0, behavior: "instant" });
      positionsRef.current.set(nextId, job.top);
      ignoreScrollRef.current = false;
    };
    apply();
    const frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [location.hash, location.key, location.pathname, navigationType]);
}
