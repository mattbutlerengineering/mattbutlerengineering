import type { ChatMessage } from "./types.js";

/**
 * Keeps a chat conversation for the life of the browser tab, so a reload does
 * not lose it and two mounted panels with the same key (a drawer and a page)
 * show the same one. sessionStorage, not localStorage: a conversation holds
 * guest details and must not outlive the tab on a shared device.
 */

export interface StoredConversation {
  conversationId: string;
  messages: ChatMessage[];
  /** Indexes of the replies that proposed a write still waiting for an answer. */
  pending?: number[];
  /** The same for a write that was confirmed and not reported saved: it may have run. */
  unconfirmed?: number[];
  /** The stored copy's id for this conversation, once the host's `remote` has created one. */
  remoteId?: string;
  /** Key of the last message known to be in the stored copy; later ones may exist only here. */
  syncedThrough?: string;
}

type Listener = () => void;

const listeners = new Map<string, Map<object, Listener>>();

function isIndexList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((at) => Number.isInteger(at));
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const { role, content } = value as Record<string, unknown>;
  return (role === "user" || role === "assistant") && typeof content === "string";
}

/** Storage is outside our control: anything that is not a conversation reads as none. */
export function loadConversation(key: string): StoredConversation | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { conversationId, messages } = parsed as Record<string, unknown>;
    if (typeof conversationId !== "string" || !Array.isArray(messages)) return null;
    if (!messages.every(isChatMessage)) return null;
    const { pending, unconfirmed, remoteId, syncedThrough } = parsed as Record<string, unknown>;
    return {
      conversationId,
      messages,
      ...(typeof remoteId === "string" ? { remoteId } : {}),
      ...(typeof syncedThrough === "string" ? { syncedThrough } : {}),
      ...(isIndexList(pending) ? { pending } : {}),
      ...(isIndexList(unconfirmed) ? { unconfirmed } : {}),
    };
  } catch {
    // Unreadable or blocked storage: start a fresh conversation.
    return null;
  }
}

function notifyOthers(key: string, source: object): void {
  listeners.get(key)?.forEach((listener, owner) => {
    if (owner !== source) listener();
  });
}

/** True while a mounted chat other than `source` holds `key`. */
export function hasOtherLiveChat(key: string, source: object): boolean {
  const owners = listeners.get(key);
  return !!owners && (owners.size > 1 || (owners.size === 1 && !owners.has(source)));
}

/** True while a mounted chat holds `key`: whatever it has pending is still on screen. */
export function hasLiveChat(key: string): boolean {
  return (listeners.get(key)?.size ?? 0) > 0;
}

/**
 * `source` identifies the caller, which is not told about its own write. Pass
 * `notify: false` when only the pending marks changed: others have nothing to show.
 */
export function saveConversation(
  key: string,
  conversation: StoredConversation,
  source: object,
  notify = true
): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(conversation));
  } catch {
    // Full or blocked storage: the chat still works, it just will not survive a reload.
    return;
  }
  if (notify) notifyOthers(key, source);
}

/**
 * Marks that a turn is about to start, and returns the id of the conversation it
 * belongs to: the stored one if another chat began it. A turn is only saved while
 * its conversation is still there, so clearing it (New chat, sign-out) is final.
 */
export function claimConversation(key: string, conversationId: string, source: object): string {
  const kept = loadConversation(key);
  if (kept) return kept.conversationId;
  saveConversation(key, { conversationId, messages: [] }, source, false);
  return conversationId;
}

export function clearConversation(key: string, source: object): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Blocked storage held nothing to clear, so no other chat has anything to drop.
    return;
  }
  notifyOthers(key, source);
}

/**
 * Confirmed writes awaiting their report, listed per conversation: a `storageKey`,
 * or the chat itself when it has none. Starting over would drop that report, or let
 * it save the old conversation over the new one, so every chat on the key waits.
 * Another chat's turn would go out without the outcome, so those wait to send too.
 */
const confirms = new Map<string | object, readonly { source: object }[]>();
const confirmListeners = new Set<Listener>();

function setConfirms(key: string | object, next: readonly { source: object }[]): void {
  if (next.length > 0) confirms.set(key, next);
  else confirms.delete(key);
  confirmListeners.forEach((listener) => listener());
}

export function isConfirmInFlight(key: string | object): boolean {
  return confirms.has(key);
}

/** True while a chat other than `source` has a confirm in flight on `key`. */
export function isConfirmingElsewhere(key: string | object, source: object): boolean {
  return confirms.get(key)?.some((confirm) => confirm.source !== source) ?? false;
}

/** Marks `source`'s confirm in flight on `key` until the returned function is first called. */
export function beginConfirm(key: string | object, source: object): () => void {
  const confirm = { source };
  setConfirms(key, [...(confirms.get(key) ?? []), confirm]);
  return () => {
    const current = confirms.get(key);
    if (!current?.includes(confirm)) return;
    setConfirms(
      key,
      current.filter((other) => other !== confirm)
    );
  };
}

/** Calls `listener` when any confirm starts or ends. Returns the unsubscribe. */
export function subscribeToConfirms(listener: Listener): () => void {
  confirmListeners.add(listener);
  return () => {
    confirmListeners.delete(listener);
  };
}

/** Calls `listener` when another `source` saves or clears `key`. Returns the unsubscribe. */
export function subscribeToConversation(
  key: string,
  source: object,
  listener: Listener
): () => void {
  const forKey = listeners.get(key) ?? new Map<object, Listener>();
  listeners.set(key, forKey);
  forKey.set(source, listener);
  return () => {
    forKey.delete(source);
    if (forKey.size === 0) listeners.delete(key);
  };
}
