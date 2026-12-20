import { useCallback, useRef, useState } from "react";
import { useAuth } from "@mbe/auth/react";
import type { FormChatAdapter } from "./form-chat-adapter.js";
import type { FallbackReason } from "./form-chat-stream.js";
import { useFilledMarks } from "./useFilledMarks.js";

export interface FormChat {
  /** False when signed out or with no venue: the toggle and panel render nothing. */
  available: boolean;
  open: boolean;
  /** Why the chat stepped aside; `"ceiling"` disables the toggle, `"error"` allows retrying. */
  asideReason: FallbackReason | undefined;
  accessToken: string | null;
  /** Callback ref for the toggle button, so closing the chat can return focus to it. */
  toggleRef: (element: HTMLButtonElement | null) => void;
  toggle: () => void;
  /** Closes the chat and returns focus to the toggle. */
  close: () => void;
  stepAside: (reason: FallbackReason) => void;
  /** Clears a transient `"error"` step-aside and re-opens the chat panel. */
  retry: () => void;
  marks: ReturnType<typeof useFilledMarks>;
}

/**
 * The state one form's chat shares between its toggle, its panel and its fields: open or not,
 * stepped aside or not, and which fields the chat filled.
 */
export function useFormChat(
  adapter: FormChatAdapter,
  venueId: string | null | undefined
): FormChat {
  const { isAuthenticated, accessToken } = useAuth();
  const [open, setOpen] = useState(false);
  const [asideReason, setAsideReason] = useState<FallbackReason | undefined>(undefined);
  const toggleElementRef = useRef<HTMLButtonElement | null>(null);
  const marks = useFilledMarks(adapter.draftOf(), adapter.fieldGroup);

  const toggleRef = useCallback((element: HTMLButtonElement | null) => {
    toggleElementRef.current = element;
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    toggleElementRef.current?.focus();
  }, []);
  const retry = useCallback(() => {
    setAsideReason(undefined);
    setOpen(true);
  }, []);
  const toggle = useCallback(() => {
    if (asideReason === "ceiling") return;
    if (asideReason === "error") {
      setAsideReason(undefined);
      setOpen(true);
      return;
    }
    if (open) close();
    else setOpen(true);
  }, [asideReason, open, close]);
  const stepAside = useCallback((reason: FallbackReason) => {
    setAsideReason(reason);
    setOpen(false);
  }, []);

  return {
    available: isAuthenticated && Boolean(venueId),
    open,
    asideReason,
    accessToken,
    toggleRef,
    toggle,
    close,
    stepAside,
    retry,
    marks,
  };
}
