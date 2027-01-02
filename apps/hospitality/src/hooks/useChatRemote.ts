import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiClientError, type ChatConversationsClient } from "@mbe/api-client";
import type { ChatPanelProps } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useApiClient } from "./useApiClient.js";
import { CHAT_CONVERSATIONS_QUERY_KEY } from "./useChatHistory.js";
import { isDemoSessionActive } from "../lib/demo-session.js";

type ChatRemote = NonNullable<ChatPanelProps["remote"]>;
type Page = NonNullable<Awaited<ReturnType<ChatRemote["load"]>>>;

/** How many stored messages one read returns: the latest page, then each page back. */
const PAGE_SIZE = 50;

function isStatus(error: unknown, status: number): boolean {
  return error instanceof ApiClientError && error.statusCode === status;
}

/**
 * The staff chat's stored copy, over the saved-conversations API. Message text goes only to
 * that API: nothing here logs it or sends it to analytics. A failure rejects, and the chat
 * falls back to its tab copy.
 */
export function createChatRemote(
  client: ChatConversationsClient,
  venueId: string,
  options: { skipAutoLoad?: boolean; onSaved?: () => void } = {}
): ChatRemote {
  const read = async (id: string, before?: number): Promise<Page | null> => {
    try {
      const found = await client.get(id, venueId, {
        limit: PAGE_SIZE,
        ...(before === undefined ? {} : { before }),
      });
      return {
        conversationId: found.id,
        messages: found.messages.map((m) => ({
          position: m.position,
          key: m.idempotencyKey,
          role: m.role,
          content: m.content,
          toolState: m.toolState,
          proposalState: m.proposalState,
        })),
      };
    } catch (error) {
      // Gone, or not this user's: the same answer, so the chat starts a new one.
      if (isStatus(error, 404)) return null;
      throw error;
    }
  };

  return {
    async load(conversationId) {
      const id =
        conversationId ??
        (options.skipAutoLoad ? undefined : (await client.list(venueId, { limit: 1 }))[0]?.id);
      return id ? read(id) : null;
    },
    loadEarlier: (conversationId, beforePosition) => read(conversationId, beforePosition),
    create: async () => (await client.create(venueId)).id,
    putMessage: async (conversationId, key, message) => {
      await client.putMessage(conversationId, key, { venueId, ...message });
      options.onSaved?.();
    },
    async setProposal(conversationId, key, state) {
      try {
        await client.setProposal(conversationId, key, { venueId, state });
      } catch (error) {
        // It already has an outcome: nothing more to record.
        if (!isStatus(error, 409)) throw error;
      }
    },
  };
}

/** The stored copy of the signed-in user's chat at the selected venue, or none before a venue is. */
export function useChatRemote(options: { skipAutoLoad?: boolean } = {}): ChatRemote | undefined {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { selectedVenue } = useVenue();
  const venueId = selectedVenue?.id;
  const skipAutoLoad = Boolean(options.skipAutoLoad);
  const demo = isDemoSessionActive();
  return useMemo(
    () =>
      venueId && !demo
        ? createChatRemote(api.chatConversations, venueId, {
            skipAutoLoad,
            // The saved-chats list is read once; a message adds, renames or reorders its rows.
            onSaved: () =>
              void queryClient.invalidateQueries({ queryKey: [CHAT_CONVERSATIONS_QUERY_KEY] }),
          })
        : undefined,
    [api, venueId, skipAutoLoad, queryClient, demo]
  );
}
