import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { STAGES, TOUR_START, advance, replay, togglePause, type Playback } from "./tour-script.js";

export interface TourPlayback {
  readonly stage: Playback["stage"];
  readonly run: number;
  readonly paused: boolean;
  readonly done: boolean;
  readonly togglePause: () => void;
  readonly replay: () => void;
}

function tabIsVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/**
 * Runs the tour clock. `running` is derived (not user-paused, not done, box on
 * screen, tab visible) and never stored, so scrolling back cannot undo a user's
 * Pause. The stage timer keeps its remaining time across pauses. Without
 * IntersectionObserver the box counts as on screen; without getAnimations only
 * the timer pauses.
 */
export function useTourPlayback(boxRef: RefObject<HTMLElement | null>): TourPlayback {
  const [state, setState] = useState<Playback>(TOUR_START);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(tabIsVisible);

  const running = !state.userPaused && !state.done && onScreen && tabVisible;

  const remainingRef = useRef(STAGES[state.stage]!.durationMs);
  const pausedAnimationsRef = useRef<Animation[]>([]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setOnScreen(last.isIntersecting);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [boxRef]);

  useEffect(() => {
    const onChange = () => setTabVisible(tabIsVisible());
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  // A new stage or run starts with its full duration. Declared before the timer
  // effect so it runs first.
  useEffect(() => {
    remainingRef.current = STAGES[state.stage]!.durationMs;
  }, [state.stage, state.run]);

  useEffect(() => {
    if (!running) return undefined;
    const startedAt = Date.now();
    const id = setTimeout(() => setState(advance), remainingRef.current);
    return () => {
      clearTimeout(id);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt));
    };
  }, [running, state.stage, state.run]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof box.getAnimations !== "function") return;
    if (running) {
      for (const anim of pausedAnimationsRef.current) {
        if (anim.playState === "paused") anim.play();
      }
      pausedAnimationsRef.current = [];
      return;
    }
    const live = box.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
    live.forEach((a) => a.pause());
    pausedAnimationsRef.current = [...pausedAnimationsRef.current, ...live];
  }, [running, state.stage, state.run, boxRef]);

  const onTogglePause = useCallback(() => setState(togglePause), []);
  const onReplay = useCallback(() => setState(replay), []);

  return {
    stage: state.stage,
    run: state.run,
    paused: state.userPaused,
    done: state.done,
    togglePause: onTogglePause,
    replay: onReplay,
  };
}
