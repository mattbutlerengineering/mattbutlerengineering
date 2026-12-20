import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatHandoff } from "@mbe/api-client";
import type { HandoffDraft, HandoffRequest } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useVenueTeam } from "./useVenueTeam.js";
import { useApiClient } from "./useApiClient.js";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const CHAT_HANDOFFS_QUERY_KEY = "chatHandoffs" as const;
const OPEN_SHIFT_QUEUE_ID = "open-shift-queue";

export const useOpenChatHandoffs = createQueryHook<ChatHandoff[], { venueId?: string | null }>({
  key: CHAT_HANDOFFS_QUERY_KEY,
  fetcher: async (params, api) => api.chatHandoffs.list(params!.venueId!),
  getEnabled: (params) => Boolean(params?.venueId),
});

export const useClaimChatHandoff = createMutationHook<{ venueId: string; id: string }, ChatHandoff>(
  {
    mutationFn: async (api, { venueId, id }) => api.chatHandoffs.claim(venueId, id),
    invalidateKeys: CHAT_HANDOFFS_QUERY_KEY,
  }
);

export const useResolveChatHandoff = createMutationHook<
  { venueId: string; id: string },
  ChatHandoff
>({
  mutationFn: async (api, { venueId, id }) => api.chatHandoffs.resolve(venueId, id),
  invalidateKeys: CHAT_HANDOFFS_QUERY_KEY,
});

export function useChatHandoffPanel() {
  const { t } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { selectedVenueId } = useVenue();
  const { data: team } = useVenueTeam({ venueId: selectedVenueId });

  const handoffDraft = useMemo<HandoffDraft | undefined>(() => {
    if (!selectedVenueId) return undefined;
    const queueLabel = t("chat.handoff.openQueue");
    const teamRecipients = (team?.members ?? [])
      .filter((member) => !member.isViewer)
      .map((member) => ({
        id: member.userSub,
        label: `${member.userSub} (${member.role})`,
      }));
    return {
      manager: teamRecipients[0]?.label ?? queueLabel,
      reason: t("chat.handoff.defaultReason"),
      summary: t("chat.handoff.defaultSummary"),
      suggestedNextStep: t("chat.handoff.defaultNextStep"),
      recipients: [{ id: OPEN_SHIFT_QUEUE_ID, label: queueLabel }, ...teamRecipients],
      defaultRecipientId: OPEN_SHIFT_QUEUE_ID,
      editableNote: true,
    };
  }, [selectedVenueId, team?.members, t]);

  const onHandoff = useCallback(
    async (request: HandoffRequest) => {
      if (!selectedVenueId) return;
      const isQueue = !request.recipientId || request.recipientId === OPEN_SHIFT_QUEUE_ID;
      await api.chatHandoffs.create({
        venueId: selectedVenueId,
        recipientId: isQueue ? null : request.recipientId,
        recipientLabel: request.recipientLabel ?? null,
        reason: request.reason,
        summary: request.summary,
        suggestedNextStep: request.suggestedNextStep,
        note: request.note ?? null,
        pendingActions: request.pendingActions,
      });
      await queryClient.invalidateQueries({ queryKey: [CHAT_HANDOFFS_QUERY_KEY] });
    },
    [api, queryClient, selectedVenueId]
  );

  return { handoffDraft, onHandoff: selectedVenueId ? onHandoff : undefined };
}
