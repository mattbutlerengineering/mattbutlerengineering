import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatConversationSummary } from "@mbe/api-client";
import { useToast, type ChatPanelProps } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

export const CHAT_CONVERSATIONS_QUERY_KEY = "chatConversations" as const;

const useChatConversations = createQueryHook<
  ChatConversationSummary[],
  { venueId?: string | null; limit?: number }
>({
  key: CHAT_CONVERSATIONS_QUERY_KEY,
  fetcher: async (params, api) =>
    api.chatConversations.list(params!.venueId!, { limit: params?.limit ?? 30 }),
  getEnabled: (params) => Boolean(params?.venueId),
});

const useDeleteChatConversation = createMutationHook<{ venueId: string; id: string }, void>({
  mutationFn: async (api, { venueId, id }) => {
    await api.chatConversations.remove(id, venueId);
  },
  invalidateKeys: CHAT_CONVERSATIONS_QUERY_KEY,
});

function readStoredRemoteId(storageKey: string | undefined): string | undefined {
  if (!storageKey) return undefined;
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { remoteId?: unknown };
    return typeof parsed.remoteId === "string" ? parsed.remoteId : undefined;
  } catch {
    return undefined;
  }
}

function writeStoredThread(storageKey: string | undefined, remoteId?: string): boolean {
  if (!storageKey) return false;
  try {
    if (remoteId) {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          conversationId: crypto.randomUUID(),
          remoteId,
          messages: [],
        })
      );
    } else {
      sessionStorage.removeItem(storageKey);
    }
    return true;
  } catch {
    // Blocked storage: the remounted chat still starts fresh in memory.
    return false;
  }
}

export interface ChatHistoryPanelResult {
  readonly history: NonNullable<ChatPanelProps["history"]>;
  /** Key suffix that forces ChatPanel to remount when switching or starting a thread. */
  readonly sessionRevision: number;
  /** True right after staff click New chat so useChatRemote skips auto-loading the latest thread. */
  readonly skipAutoLoad: boolean;
}

/**
 * Connects Rialto's `ChatHistory` panel view to saved venue conversations (#13632).
 * Works inside both the `DashboardLayout` slideout and standalone `ChatPage`.
 */
export function useChatHistoryPanel(storageKey: string | undefined): ChatHistoryPanelResult {
  const { selectedVenue } = useVenue();
  const venueId = selectedVenue?.id;
  const query = useChatConversations({ venueId, limit: 30 });
  const deleteMutation = useDeleteChatConversation();

  const [sessionRevision, setSessionRevision] = useState(0);
  // Kept with its venue's key: a fresh start at one venue says nothing about another (#14671).
  const [freshKey, setFreshKey] = useState<string>();
  const { t } = useTranslation();
  const { toast } = useToast();

  const skipAutoLoad = storageKey !== undefined && freshKey === storageKey;
  const activeId = readStoredRemoteId(storageKey);

  const handleOpen = useCallback(
    (id: string) => {
      writeStoredThread(storageKey, id);
      setFreshKey(undefined);
      setSessionRevision((rev) => rev + 1);
    },
    [storageKey]
  );

  const handleNew = useCallback(() => {
    writeStoredThread(storageKey);
    setFreshKey(storageKey);
    setSessionRevision((rev) => rev + 1);
  }, [storageKey]);

  const { mutateAsync: removeChat } = deleteMutation;
  const handleDelete = useCallback(
    async (id: string) => {
      if (!venueId) return;
      try {
        await removeChat({ venueId, id });
      } catch (error) {
        toast({
          title: t("chat.deleteFailed"),
          description: describeApiError(error, t).detail,
          variant: "error",
        });
        return;
      }
      if (id === readStoredRemoteId(storageKey)) handleNew();
    },
    [venueId, removeChat, storageKey, handleNew, t, toast]
  );

  const history = useMemo<NonNullable<ChatPanelProps["history"]>>(() => {
    const state = query.isLoading ? "loading" : query.error && !query.data ? "error" : "ready";
    return {
      conversations: (query.data ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        updatedAt: c.updatedAt,
      })),
      activeId,
      state,
      onRetry: () => {
        void query.refetch();
      },
      onOpen: handleOpen,
      onNew: handleNew,
      onDelete: (id) => void handleDelete(id),
    };
  }, [query, activeId, handleOpen, handleNew, handleDelete]);

  return { history, sessionRevision, skipAutoLoad };
}
