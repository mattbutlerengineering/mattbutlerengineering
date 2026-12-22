import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Captures the focused element when `open` transitions to `true` and restores
 * focus to it when `open` transitions to `false` OR the component unmounts
 * while still open (e.g. a parent stops rendering it entirely instead of
 * toggling `open` to `false` first).
 *
 * The restore uses `requestAnimationFrame` so it fires after the overlay's
 * exit animation has removed the panel from the DOM — matching the existing
 * per-overlay rAF pattern and the fake-timer approach used in accessibility
 * tests (`vi.useFakeTimers()` + `vi.runAllTimers()`).
 *
 * The capture itself runs in a `useLayoutEffect`, not a `useEffect` — layout
 * effects always flush before passive effects regardless of hook-declaration
 * order. A consumer (e.g. DropdownMenu) that moves focus onto its own content
 * from a `useLayoutEffect` of its own would otherwise win the race: this
 * hook's plain-`useEffect` capture ran after that steal and recorded the
 * just-focused menu item as "the trigger," so closing restored focus to the
 * menu item instead of the real trigger (#5618).
 *
 * @param open - Whether the overlay is currently open.
 * @returns `skipRestore` — call it just before closing when focus is being handed
 * onward on purpose (Tab out of a menu), so the pending restore does not yank it
 * back to the trigger. It applies to the next close only.
 *
 * @example
 * function MyDialog({ open, onClose }) {
 *   useReturnFocus(open);
 *   // ...
 * }
 */
export interface UseReturnFocusOptions {
  /**
   * When `true`, skip restoring focus if `document.activeElement` moved to a
   * different connected element after close before the deferred restore frame
   * ran (used by `Popover` / `DatePicker` so clicking or tabbing onward to the
   * next field is never undone). Defaults to `false` so modal dialogs keep
   * unconditional restore unless `returnFocus={false}` is passed.
   */
  readonly preserveMovedFocus?: boolean;
}

export function useReturnFocus(open: boolean, options?: UseReturnFocusOptions): () => void {
  const triggerRef = useRef<Element | null>(null);
  const skipRef = useRef(false);
  const preserveMovedFocusRef = useRef(Boolean(options?.preserveMovedFocus));
  useLayoutEffect(() => {
    preserveMovedFocusRef.current = Boolean(options?.preserveMovedFocus);
  }, [options?.preserveMovedFocus]);
  const skipRestore = useCallback(() => {
    skipRef.current = true;
  }, []);

  const pendingRef = useRef<{ frame: number; trigger: Element | null } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    // An effect that re-runs before its restore frame (StrictMode replaying a mount) is the same
    // opening, not a new one: cancel the restore and keep the original trigger. Capturing again
    // would record the element the overlay just focused, and the stale restore would pull focus
    // out of the overlay.
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending) cancelAnimationFrame(pending.frame);
    triggerRef.current = pending ? pending.trigger : document.activeElement;

    // Cleanup runs both when `open` transitions to `false` and on unmount
    // while `open` is still `true` — so restoring focus here covers both.
    return () => {
      const captured = triggerRef.current;
      triggerRef.current = null;
      const skip = skipRef.current;
      skipRef.current = false;
      if (skip) return;
      const activeAtClose = document.activeElement;
      const preserveMovedFocus = preserveMovedFocusRef.current;
      const frame = requestAnimationFrame(() => {
        pendingRef.current = null;
        if (preserveMovedFocus) {
          const active = document.activeElement;
          // Only restore focus if it was dropped to body/root, detached, or stayed on the
          // closing element; if focus already moved onward before this frame ran, leave it there.
          if (
            active !== null &&
            active.isConnected &&
            active !== document.body &&
            active !== document.documentElement &&
            active !== activeAtClose
          ) {
            return;
          }
        }
        (captured as HTMLElement | null)?.focus();
      });
      pendingRef.current = { frame, trigger: captured };
    };
  }, [open]);

  return skipRestore;
}
