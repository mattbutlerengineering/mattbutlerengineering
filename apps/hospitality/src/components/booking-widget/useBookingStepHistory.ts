import { useEffect, useLayoutEffect, useRef } from "react";
import {
  bookingHistoryUrl,
  isLaterHistoryStep,
  readBookingHistoryStep,
  type BookingHistoryStep,
} from "./booking-step-history.js";

const BOOKING_HISTORY_FLAG = "mbeBookingHistory";

interface BookingHistoryState {
  idx?: number;
  [BOOKING_HISTORY_FLAG]?: true;
  bookingHistoryStep?: BookingHistoryStep;
  bookingHistoryPrev?: BookingHistoryStep | null;
  bookingHistoryStartIdx?: number;
  bookingFlowPushed?: boolean;
}

function currentHistoryState(): BookingHistoryState {
  const state = window.history.state;
  return state && typeof state === "object" ? (state as BookingHistoryState) : {};
}

function writeHistory(
  step: BookingHistoryStep,
  mode: "push" | "replace",
  previous: BookingHistoryStep | null
): void {
  const current = currentHistoryState();
  const idx = typeof current.idx === "number" ? current.idx : 0;
  const nextIdx = mode === "push" ? idx + 1 : idx;
  const nextState: BookingHistoryState = {
    ...current,
    idx: nextIdx,
    [BOOKING_HISTORY_FLAG]: true,
    bookingHistoryStep: step,
    bookingHistoryPrev: previous,
    bookingHistoryStartIdx:
      typeof current.bookingHistoryStartIdx === "number" ? current.bookingHistoryStartIdx : idx,
    bookingFlowPushed: mode === "push",
  };
  const url = bookingHistoryUrl(window.location.href, step);
  if (mode === "push") window.history.pushState(nextState, "", url);
  else window.history.replaceState(nextState, "", url);
}

function previousBookingHistoryStep(): BookingHistoryStep | null {
  return currentHistoryState().bookingHistoryPrev ?? null;
}

export function retreatBookingHistory(target: BookingHistoryStep, apply: () => void): void {
  if (previousBookingHistoryStep() === target) {
    window.history.back();
    return;
  }
  apply();
}

/** Rewinds to the booking flow's first history entry, or applies `apply` if none was recorded. */
export function rewindBookingHistoryToStart(apply: () => void): void {
  const current = currentHistoryState();
  if (
    current[BOOKING_HISTORY_FLAG] &&
    typeof current.idx === "number" &&
    typeof current.bookingHistoryStartIdx === "number" &&
    current.idx > current.bookingHistoryStartIdx
  ) {
    window.history.go(current.bookingHistoryStartIdx - current.idx);
    return;
  }
  apply();
}

/**
 * Keeps the booking step in the URL and in history entries so the browser
 * Back/Forward buttons move one booking step at a time.
 */
export function useBookingStepHistory({
  step,
  onPop,
  skipSync,
  enabled = true,
}: {
  step: BookingHistoryStep;
  onPop: (requested: BookingHistoryStep | null, source: "initial" | "pop") => void;
  /** Confirmation owns its own Back behaviour (bfcache / manage). */
  skipSync?: boolean;
  /** Staff demo embeds must not rewrite the dashboard URL. */
  enabled?: boolean;
}): void {
  const stepRef = useRef(step);
  const onPopRef = useRef(onPop);
  const skipSyncRef = useRef(skipSync);
  const applyingPopRef = useRef(false);
  const primedRef = useRef(false);
  const clearGuardRef = useRef<number | null>(null);

  const scheduleClearGuard = () => {
    if (clearGuardRef.current !== null) window.clearTimeout(clearGuardRef.current);
    clearGuardRef.current = window.setTimeout(() => {
      clearGuardRef.current = null;
      applyingPopRef.current = false;
    }, 0);
  };

  useLayoutEffect(() => {
    stepRef.current = step;
    onPopRef.current = onPop;
    skipSyncRef.current = skipSync;
  }, [step, onPop, skipSync]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onPopState = () => {
      applyingPopRef.current = true;
      onPopRef.current(readBookingHistoryStep(window.location.search), "pop");
      // React flushes the resulting render in a microtask; keep the guard up
      // through that paint so the step effect does not rewrite history.
      scheduleClearGuard();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (clearGuardRef.current !== null) window.clearTimeout(clearGuardRef.current);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    if (!primedRef.current) {
      primedRef.current = true;
      const requested = readBookingHistoryStep(window.location.search);
      if (requested && requested !== "date-party") {
        applyingPopRef.current = true;
        onPopRef.current(requested, "initial");
        scheduleClearGuard();
      }
      writeHistory(stepRef.current, "replace", null);
      return;
    }

    if (skipSyncRef.current || applyingPopRef.current) {
      if (skipSyncRef.current) writeHistory(step, "replace", previousBookingHistoryStep());
      return;
    }

    const urlStep = readBookingHistoryStep(window.location.search) ?? "date-party";
    if (urlStep === step) return;
    if (isLaterHistoryStep(step, urlStep)) writeHistory(step, "push", urlStep);
    else writeHistory(step, "replace", previousBookingHistoryStep());
  }, [step, enabled]);
}
