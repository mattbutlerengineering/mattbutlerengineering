import { useEffect, useRef, useState } from "react";

interface ReplyAnnouncementInput {
  /** True from send until the reply ends, however it ends. */
  busy: boolean;
  /** What to say while busy: a fixed phrase or the running tool step. Never the partial reply. */
  progress: string;
  /** What to say once the turn ends with a reply, or "" when it ended with none. */
  done: string;
}

/**
 * The one string a screen reader should hear about a reply.
 *
 * Streamed text is never announced token by token: that re-reads the whole
 * reply on every chunk. While busy it says `progress`; when the turn ends it
 * says `done` once. The reply text is not repeated here, so the page holds one
 * copy of it. A turn stopped before any reply says nothing.
 */
export function useReplyAnnouncement({ busy, progress, done }: ReplyAnnouncementInput): string {
  const [finished, setFinished] = useState("");
  const wasBusy = useRef(false);

  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      setFinished("");
      return;
    }
    if (wasBusy.current) {
      wasBusy.current = false;
      setFinished(done);
    }
  }, [busy, done]);

  return busy ? progress : finished;
}
