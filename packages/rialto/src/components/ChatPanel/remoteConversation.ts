import type { ChatMessage, PendingAction, RemoteChatMessage, SentState } from "./types.js";
import { withNoteOnReply, type PendingEntry } from "./pendingActions.js";

/** A proposal as stored with the reply that made it: what a resumed card needs to confirm. */
export interface StoredProposal {
  action: PendingAction;
  context?: Readonly<Record<string, unknown>>;
}

interface ToolState {
  extras?: Partial<ChatMessage>;
  proposals?: StoredProposal[];
  /** A confirmed write that was reported saved: `unconfirmed` is final on the server, this is not. */
  saved?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What is stored beside a message's text: its extras, the proposals it made, and whether they saved. */
export function toToolState(
  message: ChatMessage,
  proposals: readonly StoredProposal[],
  saved: boolean
): ToolState {
  const { role: _role, content: _content, key: _key, ...extras } = message;
  return {
    ...(Object.keys(extras).length > 0 ? { extras } : {}),
    ...(proposals.length > 0 ? { proposals: [...proposals] } : {}),
    ...(saved ? { saved } : {}),
  };
}

function isStoredProposal(value: unknown): value is StoredProposal {
  if (!isRecord(value) || !isRecord(value.action)) return false;
  const { actionId, toolName, toolInput } = value.action;
  return typeof actionId === "string" && typeof toolName === "string" && isRecord(toolInput);
}

function readToolState(value: unknown): ToolState {
  if (!isRecord(value)) return {};
  return {
    ...(isRecord(value.extras) ? { extras: value.extras as Partial<ChatMessage> } : {}),
    ...(Array.isArray(value.proposals)
      ? { proposals: value.proposals.filter(isStoredProposal) }
      : {}),
    ...(value.saved === true ? { saved: true } : {}),
  };
}

/**
 * Chat state for stored messages. A pending proposal comes back as a pending entry (the
 * confirm path re-validates it); an unconfirmed one only as a note, so nothing can send
 * it again; a cancelled one as a note.
 */
export function fromRemote(
  stored: readonly RemoteChatMessage[],
  notes: { actionCancelled: string; actionNotSaved: string }
): { messages: ChatMessage[]; entries: PendingEntry[] } {
  const entries: PendingEntry[] = [];
  const messages = stored
    .filter((m) => m.role === "user" || m.role === "assistant")
    .reduce<ChatMessage[]>((list, m) => {
      const state = readToolState(m.toolState);
      const at = list.length;
      const message: ChatMessage = {
        ...state.extras,
        role: m.role as ChatMessage["role"],
        content: m.content,
        key: m.key,
      };
      if (m.proposalState === "pending") {
        state.proposals?.forEach(({ action, context }) => entries.push({ action, context, at }));
      }
      const note =
        m.proposalState === "cancelled"
          ? notes.actionCancelled
          : m.proposalState === "unconfirmed" && !state.saved
            ? notes.actionNotSaved
            : null;
      const next = [...list, message];
      return note ? withNoteOnReply(next, at, note) : next;
    }, []);
  return { messages, entries };
}

/**
 * The stored page, with any local messages around it: earlier ones this tab already
 * loaded stay ahead of it, and ones the server has not seen (written offline) follow it.
 */
export function mergeUnsynced(
  remote: ChatMessage[],
  local: ChatMessage[],
  syncedThrough?: string
): ChatMessage[] {
  const known = new Set(remote.map((m) => m.key));
  const matched = local.flatMap((m, i) => (m.key && known.has(m.key) ? [i] : []));
  const first = matched[0];
  const last = matched.at(-1);
  if (first === undefined || last === undefined) {
    // No overlap: what this tab knows the server holds is older than the page, the rest is newer.
    const stored = syncedThrough ? local.findIndex((m) => m.key === syncedThrough) : -1;
    return [...local.slice(0, stored + 1), ...remote, ...local.slice(stored + 1)];
  }
  return [...local.slice(0, first), ...remote, ...local.slice(last + 1)];
}

/** What the server already holds for each stored message, so a push does not repeat it. */
export function sentStates(stored: readonly RemoteChatMessage[]): SentState[] {
  return stored.map((m) => ({
    key: m.key,
    proposal:
      m.proposalState === "pending" || m.proposalState === "unconfirmed" ? m.proposalState : null,
    saved: readToolState(m.toolState).saved === true,
  }));
}
