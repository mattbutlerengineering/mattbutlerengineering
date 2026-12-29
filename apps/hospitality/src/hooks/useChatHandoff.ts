import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatHandoff } from "@mbe/api-client";
import type { TeamMember, TeamRole } from "@mbe/types";
import type { HandoffDraft, HandoffRequest } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useVenueTeam } from "./useVenueTeam.js";
import { useChatStorageKey } from "./useChatStorageKey.js";
import { useApiClient } from "./useApiClient.js";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const CHAT_HANDOFFS_QUERY_KEY = "chatHandoffs" as const;
/** No live event says a handoff was sent, so open screens ask; the API allows 200 calls an hour. */
const HANDOFF_POLL_MS = 2 * 60_000;
const OPEN_SHIFT_QUEUE_ID = "open-shift-queue";
const RECENT_MESSAGE_COUNT = 4;
const MAX_TURN_SNIPPET_CHARS = 110;
const MAX_SUMMARY_CHARS = 480;
const MAX_NEXT_STEP_CHARS = 220;

const OPAQUE_AUTH_SUBJECT = /^[a-z0-9-]+\|/i;

/** A team member shape that may also carry optional resolved profile identity fields. */
export type TeamMemberWithIdentity = TeamMember & {
  readonly displayName?: string | null;
  readonly name?: string | null;
  readonly email?: string | null;
};

export interface HandoffThreadMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

const threadListeners = new Set<() => void>();

/** Signals mounted handoff hooks that the active chat thread in sessionStorage has updated. */
export function notifyChatThreadUpdated(): void {
  threadListeners.forEach((listener) => listener());
}

/** True when a value looks like a raw IdP subject (e.g. `auth0|...`, `google-oauth2|...`). */
export function isOpaqueAuthSubject(value: string): boolean {
  return OPAQUE_AUTH_SUBJECT.test(value.trim());
}

function localizedRole(role: TeamRole, t: TFunction): string {
  return role === "manager" ? t("settings.team.roleManager") : t("settings.team.roleHost");
}

/** Resolves a human-readable display label for a venue team member, never leaking raw `auth0|...` IDs. */
function formatStaffRecipientLabel(
  member: TeamMemberWithIdentity,
  t: TFunction,
  unnamedIndex = 1,
  unnamedTotalForRole = 1
): string {
  const roleLabel = localizedRole(member.role, t);
  const identity =
    member.displayName?.trim() ||
    member.name?.trim() ||
    member.email?.trim() ||
    (!isOpaqueAuthSubject(member.userSub) ? member.userSub.trim() : "");

  if (identity) {
    return t("chat.handoff.recipientWithRole", { name: identity, role: roleLabel });
  }
  return unnamedTotalForRole > 1
    ? t("chat.handoff.numberedRole", { role: roleLabel, index: unnamedIndex })
    : roleLabel;
}

/** Formats all non-viewer team members as selectable handoff recipients without raw IdP IDs. */
export function buildTeamHandoffRecipients(
  members: readonly TeamMemberWithIdentity[] | undefined,
  t: TFunction
): { id: string; label: string }[] {
  const others = (members ?? []).filter((member) => !member.isViewer);
  const unnamedTotals: Record<TeamRole, number> = { manager: 0, host: 0 };
  for (const member of others) {
    const hasIdentity = Boolean(
      member.displayName?.trim() ||
      member.name?.trim() ||
      member.email?.trim() ||
      (!isOpaqueAuthSubject(member.userSub) && member.userSub.trim())
    );
    if (!hasIdentity) unnamedTotals[member.role] += 1;
  }

  const unnamedSeen: Record<TeamRole, number> = { manager: 0, host: 0 };
  return others.map((member) => {
    const hasIdentity = Boolean(
      member.displayName?.trim() ||
      member.name?.trim() ||
      member.email?.trim() ||
      (!isOpaqueAuthSubject(member.userSub) && member.userSub.trim())
    );
    if (!hasIdentity) unnamedSeen[member.role] += 1;
    return {
      id: member.userSub,
      label: formatStaffRecipientLabel(
        member,
        t,
        unnamedSeen[member.role],
        unnamedTotals[member.role]
      ),
    };
  });
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars - 1).trimEnd()}…`;
}

function lastSentenceOf(text: string): string {
  const parts = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) ?? text;
}

/** Reads the active tab conversation stored by Rialto's ChatPanel, if present and valid. */
function readStoredChatMessages(storageKey: string | undefined): HandoffThreadMessage[] {
  if (!storageKey || typeof sessionStorage === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return [];
    const messages = (parsed as { messages?: unknown }).messages;
    if (!Array.isArray(messages)) return [];
    return messages.filter(
      (item): item is HandoffThreadMessage =>
        typeof item === "object" &&
        item !== null &&
        ((item as { role?: unknown }).role === "user" ||
          (item as { role?: unknown }).role === "assistant") &&
        typeof (item as { content?: unknown }).content === "string"
    );
  } catch {
    return [];
  }
}

/** Derives a shift-handoff summary and suggested next step from the last 4 conversation turns. */
export function deriveHandoffFromMessages(
  messages: readonly HandoffThreadMessage[],
  t: TFunction
): { summary: string; suggestedNextStep: string } {
  const recent = messages
    .map((m) => ({ role: m.role, content: collapseWhitespace(m.content) }))
    .filter((m) => m.content.length > 0)
    .slice(-RECENT_MESSAGE_COUNT);

  if (recent.length === 0) {
    return {
      summary: t("chat.handoff.defaultSummary"),
      suggestedNextStep: t("chat.handoff.defaultNextStep"),
    };
  }

  const staffPrefix = t("chat.handoff.speakerStaff");
  const assistantPrefix = t("chat.handoff.speakerAssistant");
  const summaryLines = recent.map((turn) => {
    const prefix = turn.role === "user" ? staffPrefix : assistantPrefix;
    return `${prefix}: ${truncateText(turn.content, MAX_TURN_SNIPPET_CHARS)}`;
  });
  const summary = truncateText(summaryLines.join(" · "), MAX_SUMMARY_CHARS);

  const latest = recent.at(-1)!;
  const suggestedNextStep =
    latest.role === "user"
      ? t("chat.handoff.followUpRequest", {
          request: truncateText(latest.content, MAX_NEXT_STEP_CHARS - 20),
        })
      : truncateText(lastSentenceOf(latest.content), MAX_NEXT_STEP_CHARS);

  return { summary, suggestedNextStep };
}

export const useOpenChatHandoffs = createQueryHook<ChatHandoff[], { venueId?: string | null }>({
  key: CHAT_HANDOFFS_QUERY_KEY,
  fetcher: async (params, api) => api.chatHandoffs.list(params!.venueId!),
  getEnabled: (params) => Boolean(params?.venueId),
  refetchInterval: HANDOFF_POLL_MS,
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

export interface UseChatHandoffPanelOptions {
  /** Optional explicit thread messages (defaults to reading the active conversation from sessionStorage). */
  readonly messages?: readonly HandoffThreadMessage[];
}

export function useChatHandoffPanel(options?: UseChatHandoffPanelOptions) {
  const { t } = useTranslation();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { selectedVenueId } = useVenue();
  const storageKey = useChatStorageKey();
  const { data: team } = useVenueTeam({ venueId: selectedVenueId });
  const [threadVersion, setThreadVersion] = useState(0);

  useEffect(() => {
    const listener = () => setThreadVersion((v) => v + 1);
    threadListeners.add(listener);
    return () => {
      threadListeners.delete(listener);
    };
  }, []);

  const handoffDraft = useMemo<HandoffDraft | undefined>(() => {
    if (!selectedVenueId) return undefined;
    // Touch threadVersion so stored messages re-read after every completed chat turn.
    void threadVersion;
    const queueLabel = t("chat.handoff.openQueue");
    const teamRecipients = buildTeamHandoffRecipients(
      team?.members as readonly TeamMemberWithIdentity[] | undefined,
      t
    );
    const recentMessages = options?.messages ?? readStoredChatMessages(storageKey);
    const { summary, suggestedNextStep } = deriveHandoffFromMessages(recentMessages, t);
    return {
      manager: teamRecipients[0]?.label ?? queueLabel,
      reason: t("chat.handoff.defaultReason"),
      summary,
      suggestedNextStep,
      recipients: [{ id: OPEN_SHIFT_QUEUE_ID, label: queueLabel }, ...teamRecipients],
      defaultRecipientId: OPEN_SHIFT_QUEUE_ID,
      editableNote: true,
    };
  }, [selectedVenueId, team?.members, t, storageKey, options?.messages, threadVersion]);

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
