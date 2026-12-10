import { useEffect, useId, useRef } from "react";
import { IconButton } from "../IconButton/IconButton.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import type { ReplyFeedbackState } from "./useReplyFeedback.js";
import type { ChatFeedback } from "./types.js";
import styles from "./ReplyFeedback.module.css";

/** The server's limit on a comment. */
const COMMENT_MAX_CHARS = 1000;

function Thumb({ down, filled }: { down?: boolean; filled: boolean }) {
  return (
    <svg
      className={down ? styles.thumbDown : styles.thumb}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3Zm0 0 4-7a2 2 0 0 1 3 2l-1 4h6a2 2 0 0 1 2 2.4l-1.6 8A2 2 0 0 1 17.4 21H7" />
    </svg>
  );
}

function CommentForm({
  draft,
  onDraftChange,
  onSend,
}: {
  draft: string;
  onDraftChange: (draft: string) => void;
  onSend: () => void;
}) {
  const { messages: t } = useRialtoLocale();
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Under the last reply the box opens below the fold of the log.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={ref} className={styles.comment}>
      <label htmlFor={id} className={styles.label}>
        {t.chatFeedbackComment}
      </label>
      <textarea
        id={id}
        className={styles.input}
        rows={2}
        maxLength={COMMENT_MAX_CHARS}
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
      />
      <button type="button" className={styles.send} onClick={onSend} disabled={!draft.trim()}>
        {t.chatFeedbackSend}
      </button>
    </div>
  );
}

interface ReplyFeedbackProps {
  state: ReplyFeedbackState;
  onVote: (rating: ChatFeedback["rating"]) => void;
  onDraftChange: (draft: string) => void;
  onSendComment: () => void;
}

/** Thumbs up and down under one settled reply, with an optional comment on down. */
export function ReplyFeedback({ state, onVote, onDraftChange, onSendComment }: ReplyFeedbackProps) {
  const { messages: t } = useRialtoLocale();
  const { rating, draft = "", commentSent, failed } = state;
  return (
    <div className={styles.feedback}>
      <div className={styles.votes} role="group" aria-label={t.chatRateReply}>
        <IconButton
          size="sm"
          className={styles.vote}
          icon={<Thumb filled={rating === "up"} />}
          aria-label={t.chatGoodReply}
          aria-pressed={rating === "up"}
          onClick={() => onVote("up")}
        />
        <IconButton
          size="sm"
          className={styles.vote}
          icon={<Thumb down filled={rating === "down"} />}
          aria-label={t.chatBadReply}
          aria-pressed={rating === "down"}
          onClick={() => onVote("down")}
        />
      </div>
      {rating === "down" && !commentSent && (
        <CommentForm draft={draft} onDraftChange={onDraftChange} onSend={onSendComment} />
      )}
      {commentSent && (
        <span role="status" className={styles.label}>
          {t.chatFeedbackSent}
        </span>
      )}
      {failed && (
        <span role="alert" className={styles.label}>
          {t.chatFeedbackFailed}
        </span>
      )}
    </div>
  );
}
