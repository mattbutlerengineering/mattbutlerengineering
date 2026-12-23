import { useCallback } from "react";
import { useMotionPreset } from "../providers/useMotionPreset";

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => unknown;
};

/**
 * Progressive wrapper around `document.startViewTransition` (ADR-075).
 *
 * Provider-free and safe to call outside `<RialtoProvider>` (ADR-025).
 * Runs the update synchronously when `prefers-reduced-motion` is enabled or
 * when the browser lacks View Transitions API support.
 */
export function useViewTransition() {
  const { reduced } = useMotionPreset();

  const startTransition = useCallback(
    (update: () => void | Promise<void>): void => {
      if (reduced || typeof document === "undefined") {
        void update();
        return;
      }
      const doc = document as ViewTransitionDocument;
      if (typeof doc.startViewTransition === "function") {
        let ran = false;
        try {
          const transition = doc.startViewTransition(() => {
            ran = true;
            return update();
          }) as { finished?: Promise<unknown> } | undefined;
          transition?.finished?.catch(() => {});
        } catch {
          if (!ran) void update();
        }
        return;
      }
      void update();
    },
    [reduced]
  );

  return {
    startTransition,
    supported:
      !reduced &&
      typeof document !== "undefined" &&
      typeof (document as ViewTransitionDocument).startViewTransition === "function",
  };
}
