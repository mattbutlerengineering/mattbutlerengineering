import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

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
 * navigation, while the outgoing entry is still current. A `popstate` freezes
 * those saves: the browser may clamp scroll against the short story document
 * before the list mounts, and that clamp must not replace either entry's
 * offset.
 *
 * Hash targets (`#main-content`, other anchors) are left to the browser.
 * The first load in a tab is left alone so a reload can restore its offset.
 */
export function useScrollToTop(): void {
  const location = useLocation();
  const navigationType = useNavigationType();
  const positionsRef = useRef(new Map<string, number>());
  const activeKeyRef = useRef<string | null>(null);
  const ignoreScrollRef = useRef(false);
  const restoreRef = useRef<{ key: string; top: number } | null>(null);

  useEffect(() => {
    const save = () => {
      if (ignoreScrollRef.current) return;
      const key = activeKeyRef.current;
      if (key === null) return;
      positionsRef.current.set(key, window.scrollY);
    };
    const freeze = () => {
      ignoreScrollRef.current = true;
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
    const previousKey = activeKeyRef.current;

    if (previousKey !== null && previousKey !== nextKey && location.hash.length === 0) {
      if (navigationType === "POP") {
        const stored = positionsRef.current.get(nextKey);
        restoreRef.current = stored === undefined ? null : { key: nextKey, top: stored };
      } else {
        restoreRef.current = { key: nextKey, top: 0 };
      }
    }

    activeKeyRef.current = nextKey;

    if (location.hash.length > 0) {
      ignoreScrollRef.current = false;
      restoreRef.current = null;
      return;
    }

    const job = restoreRef.current;
    if (job === null || job.key !== nextKey) {
      ignoreScrollRef.current = false;
      return;
    }

    const apply = () => {
      ignoreScrollRef.current = true;
      window.scrollTo({ top: job.top, left: 0, behavior: "instant" });
      positionsRef.current.set(nextKey, job.top);
      ignoreScrollRef.current = false;
    };
    apply();
    const frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [location.hash, location.key, location.pathname, navigationType]);
}
