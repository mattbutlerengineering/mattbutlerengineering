import { useCallback } from "react";
import type { ChatFeedback } from "@mattbutlerengineering/rialto";
import { useApiClient } from "./useApiClient.js";

/** ChatPanel's `onFeedback`: saves a thumbs up or down on a chat answer. */
export function useChatFeedback(): (feedback: ChatFeedback) => Promise<void> {
  const api = useApiClient();
  return useCallback((feedback) => api.feedback.rateChatReply(feedback), [api]);
}
