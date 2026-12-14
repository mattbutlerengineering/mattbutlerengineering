import { useEffect, useRef, useState, type RefObject } from "react";

/** Share of the element that must be on screen before its motion plays. */
const PLAY_THRESHOLD = 0.25;

interface InViewPlaybackOptions {
  /** Keep `playing` true after the first sighting (a reveal) instead of rewinding. */
  once?: boolean;
  threshold?: number;
}

/**
 * True while the element is on screen. Motion must start when the visitor can
 * see it, not once at page load or on a timer, so callers play on true and, for
 * looping-style motion, rewind on false: leaving and returning replays it. Where
 * IntersectionObserver is missing the element plays at once rather than staying
 * hidden or still.
 */
export function useInViewPlayback<T extends HTMLElement>({
  once = false,
  threshold = PLAY_THRESHOLD,
}: InViewPlaybackOptions = {}): {
  ref: RefObject<T | null>;
  playing: boolean;
} {
  const ref = useRef<T | null>(null);
  const [playing, setPlaying] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1];
        if (!latest) return;
        if (latest.isIntersecting) {
          setPlaying(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setPlaying(false);
        }
      },
      { threshold }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [once, threshold]);

  return { ref, playing };
}
