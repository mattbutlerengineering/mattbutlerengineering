import { useCallback, useRef, useState } from "react";
import type { ChatFeedback } from "./types.js";

/** What the person has done with one reply's rating control. */
export interface ReplyFeedbackState {
  rating?: ChatFeedback["rating"];
  draft?: string;
  commentSent?: boolean;
  failed?: boolean;
}

/**
 * Rating state by trace id. Held by the panel because a closed drawer unmounts
 * the controls. Sends for one reply go out in order, so a slow earlier vote
 * cannot land on top of the one that replaced it.
 */
export function useReplyFeedback(onFeedback?: (feedback: ChatFeedback) => Promise<void>) {
  const [states, setStates] = useState<Readonly<Record<string, ReplyFeedbackState>>>({});
  const queuesRef = useRef(new Map<string, Promise<void>>());
  // Thumbs ups queued per reply: each one clears the comment sent before it.
  const upsRef = useRef(new Map<string, number>());

  const update = useCallback((traceId: string, patch: ReplyFeedbackState) => {
    setStates((current) => ({ ...current, [traceId]: { ...current[traceId], ...patch } }));
  }, []);

  const deliver = useCallback(
    (feedback: ChatFeedback) => {
      const { traceId } = feedback;
      update(traceId, { failed: false });
      if (feedback.rating === "up") {
        upsRef.current.set(traceId, (upsRef.current.get(traceId) ?? 0) + 1);
      }
      const upsBefore = upsRef.current.get(traceId);
      const next = (queuesRef.current.get(traceId) ?? Promise.resolve())
        .then(async () => {
          await onFeedback?.(feedback);
          // An earlier send may have failed after this one was queued.
          const stands = feedback.comment && upsRef.current.get(traceId) === upsBefore;
          update(traceId, { failed: false, ...(stands ? { commentSent: true } : {}) });
        })
        // The host reports the cause; the control only has to say it was not saved.
        .catch(() => update(traceId, { failed: true, commentSent: false }));
      queuesRef.current.set(traceId, next);
    },
    [onFeedback, update]
  );

  const vote = useCallback(
    (traceId: string, rating: ChatFeedback["rating"]) => {
      const held = states[traceId];
      // The same thumb again only matters after a failed send.
      if (held?.rating === rating && !held.failed) return;
      update(traceId, { rating, commentSent: false });
      deliver({ traceId, rating });
    },
    [states, update, deliver]
  );

  const sendComment = useCallback(
    (traceId: string) => {
      const comment = states[traceId]?.draft?.trim();
      if (!comment) return;
      update(traceId, { commentSent: true });
      deliver({ traceId, rating: "down", comment });
    },
    [states, update, deliver]
  );

  return { states, vote, update, sendComment };
}
