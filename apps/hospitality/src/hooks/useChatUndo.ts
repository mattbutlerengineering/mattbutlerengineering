import { useCallback, useContext } from "react";
import { useTranslation } from "react-i18next";
import { QueryClientContext } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";
import type { ChatPanelProps } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useApiClient } from "./useApiClient.js";

type OnUndo = NonNullable<ChatPanelProps["onUndo"]>;

export interface ChatUndoEntry {
  readonly undoToken: string;
  readonly venueId?: string | undefined;
}

const MAX_UNDO_ENTRIES = 100;
const API_PREFIX = "/api";
const UNDO_ENDPOINT = `${API_PREFIX}/gen/agent/undo`;

/**
 * Tab-scoped registry mapping confirmed `actionId`s to their server `undoToken`
 * (and venue), shared between the dashboard drawer and `/chat` (#12940).
 */
const undoTokens = new Map<string, ChatUndoEntry>();

export function registerChatUndoToken(actionId: string, entry: ChatUndoEntry): void {
  undoTokens.delete(actionId);
  undoTokens.set(actionId, entry);
  while (undoTokens.size > MAX_UNDO_ENTRIES) {
    const oldest = undoTokens.keys().next().value;
    if (oldest === undefined) break;
    undoTokens.delete(oldest);
  }
}

export function getChatUndoToken(actionId: string): ChatUndoEntry | undefined {
  return undoTokens.get(actionId);
}

export function clearChatUndoTokens(): void {
  undoTokens.clear();
}

function undoErrorKey(error: unknown) {
  if (error instanceof ApiClientError) {
    const type = error.problemDetails.type;
    if (type === "/errors/undo-window-closed") return "chat.undo.expired";
    if (type === "/errors/already-undone") return "chat.undo.alreadyUndone";
    if (type === "/errors/not-undoable") {
      const { code } = error.problemDetails as { readonly code?: unknown };
      if (code === "superseded") return "chat.undo.changedSince";
      if (code === "guests-notified") return "chat.undo.guestsTold";
      return "chat.undo.notUndoable";
    }
  }
  return "chat.undo.failed";
}

/**
 * ChatPanel's `onUndo` handler (#12940): calls `POST /api/gen/agent/undo` with
 * the action's undoToken and refreshes React Query caches on success.
 * On failure, rejects with a localized message so Rialto's `UndoToast` reports
 * the error inline and keeps Undo retryable inside the window.
 */
export function useChatUndo(): OnUndo {
  const api = useApiClient();
  const queryClient = useContext(QueryClientContext);
  const { selectedVenue } = useVenue();
  const { t } = useTranslation();

  return useCallback<OnUndo>(
    async (actionId: string) => {
      const entry = undoTokens.get(actionId);
      const venueId = entry?.venueId ?? selectedVenue?.id;
      if (!entry || !venueId) {
        throw new Error(t("chat.undo.failed"));
      }
      try {
        await api.client.post(UNDO_ENDPOINT, {
          venueId,
          changeId: entry.undoToken,
          undoToken: entry.undoToken,
        });
        undoTokens.delete(actionId);
        await queryClient?.invalidateQueries();
      } catch (error) {
        throw new Error(t(undoErrorKey(error)), { cause: error });
      }
    },
    [api, queryClient, selectedVenue?.id, t]
  );
}
