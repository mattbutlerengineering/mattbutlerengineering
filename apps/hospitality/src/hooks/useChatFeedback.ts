import { useCallback } from "react";
import type { ChatPanelProps } from "@mattbutlerengineering/rialto";
import { useApiClient } from "./useApiClient.js";

type OnFeedback = NonNullable<ChatPanelProps["onFeedback"]>;

/** ChatPanel's `onFeedback`: saves a thumbs up or down on a chat answer. */
export function useChatFeedback(): OnFeedback {
  const api = useApiClient();
  return useCallback<OnFeedback>((feedback) => api.feedback.rateChatReply(feedback), [api]);
}
