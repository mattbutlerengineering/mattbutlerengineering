import { useState, useRef, useCallback, useEffect, useSyncExternalStore } from "react";
import type {
  ChatMessage,
  ChatMessageElement,
  DomainContext,
  FieldDescriptor,
  PendingAction,
  ResourceCardData,
} from "./types.js";
import {
  abandonNote,
  addPending,
  isAlreadyPending,
  removePending,
  replacePending,
  withFormError,
  withNoteOnReply,
  withValues,
  type PendingEntry,
  type SavedAction,
} from "./pendingActions.js";
import {
  beginConfirm,
  clearConversation,
  hasLiveChat,
  isConfirmInFlight,
  loadConversation,
  saveConversation,
  subscribeToConfirms,
  subscribeToConversation,
} from "./conversationStore.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/**
 * The text the server sees for a message. A note rides along with its message
 * so the model learns the outcome (e.g. that the user cancelled), without
 * inventing a turn the server's strict user/assistant alternation would reject.
 */
function toWireMessage(m: ChatMessage): { role: ChatMessage["role"]; content: string } {
  return { role: m.role, content: m.note ? `${m.content}\n\n${m.note}` : m.content };
}

export type { ChatMessage, ChatMessageElement, FieldDescriptor, PendingAction };

export interface PermissionDenial {
  toolName: string;
  reason: string;
}

interface NDJSONLine {
  fields?: FieldDescriptor[];
  type:
    "text" | "tool_status" | "element" | "action_request" | "resource_card" | "permission_denied";
  cardId?: string;
  title?: string;
  reason?: string;
  content?: string;
  tool?: string;
  status?: string;
  element?: ChatMessageElement;
  actionId?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  failed?: boolean;
}

/** Wire data is untyped: a card field must carry the keys ResourceCard reads. */
function isFieldDescriptor(f: unknown): f is FieldDescriptor {
  if (typeof f !== "object" || f === null) return false;
  const { field, kind, label } = f as Record<string, unknown>;
  return typeof field === "string" && typeof kind === "string" && typeof label === "string";
}

/** Lets a confirm watch its own reply for the outcome of the write. */
interface StreamWatcher {
  /** Return true to consume the line. */
  onLine: (line: NDJSONLine) => boolean;
  /** Called once the reply ends, however it ended. */
  onEnd: () => void;
}

function toPendingAction(line: NDJSONLine): PendingAction | null {
  if (line.type !== "action_request" || !line.actionId || !line.toolName) return null;
  return {
    actionId: line.actionId,
    toolName: line.toolName,
    toolInput: line.toolInput ?? {},
    ...(line.fields ? { fields: line.fields } : {}),
  };
}

/** A streaming request issued by the chat hook. */
export interface ChatStreamRequest {
  url: string;
  body: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * Transport the host app injects: performs the request and yields each decoded
 * NDJSON line. Rialto owns no HTTP client, so the app supplies one.
 */
export type ChatStreamFn = (request: ChatStreamRequest) => AsyncIterable<unknown>;

export interface UseChatStreamOptions {
  api: string;
  stream: ChatStreamFn;
  domainContext: DomainContext;
  getAccessToken: () => string | null | Promise<string | null>;
  /**
   * Extra fields the host app merges into every request body, e.g. the
   * selected venue and its time zone, so the server knows what "tonight" means.
   */
  requestContext?: Readonly<Record<string, unknown>>;
  /**
   * Called with a queued message that was not sent (the reply was stopped, failed,
   * or ended on a proposed write), so the host can put it back in the input.
   */
  onQueueReturned?: (content: string) => void;
  /**
   * Keeps the conversation for the life of the tab under this key, and shares it
   * with any other mounted chat that uses the same key. Remount the chat (a React
   * `key`) when this changes. Omit to keep nothing.
   */
  storageKey?: string;
}

export interface UseChatStreamReturn {
  messages: ChatMessage[];
  isStreaming: boolean;
  error: Error | null;
  /** The write without fields (confirm bar) if there is one, else the newest proposal. */
  pendingAction: PendingAction | null;
  /** Pending writes that have fields, each shown as its own card. */
  proposals: PendingEntry[];
  /** Proposals saved in this conversation. */
  saved: SavedAction[];
  /** Text sent while a reply was streaming; it is sent once that reply finishes. */
  queued: string | null;
  /** Name of the tool the server reports as currently running, if any. */
  activeTool: string | null;
  /** Tool calls the server refused during the current request. */
  permissionDenials: PermissionDenial[];
  send: (content: string) => Promise<void>;
  stop: () => void;
  retry: () => Promise<void>;
  /** True while a confirmed write on this conversation awaits its report; New chat waits. */
  isConfirming: boolean;
  /** Ends the conversation and starts an empty one (not while a confirmed write is in flight). */
  reset: () => void;
  /** Confirms `actionId` (default: `pendingAction`) with any edited `values`. */
  confirmAction: (actionId?: string, values?: Record<string, unknown>) => Promise<void>;
  cancelAction: (actionId?: string) => void;
}

export function useChatStream({
  api,
  stream,
  getAccessToken,
  requestContext,
  onQueueReturned,
  storageKey,
}: UseChatStreamOptions): UseChatStreamReturn {
  const { messages: t } = useRialtoLocale();
  const [stored] = useState(() => (storageKey ? loadConversation(storageKey) : null));
  // After a reload the cards are gone: say on each reply that proposed a write that it
  // was cancelled. Another mounted chat still shows them, so leave those replies alone.
  const [reloadedPending] = useState(() =>
    storageKey && stored?.pending?.length && !hasLiveChat(storageKey) ? stored.pending : null
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    reloadedPending
      ? reloadedPending.reduce(
          (list, at) => withNoteOnReply(list, at, t.actionCancelled),
          stored?.messages ?? []
        )
      : (stored?.messages ?? [])
  );
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [entries, setEntries] = useState<PendingEntry[]>([]);
  const [saved, setSaved] = useState<SavedAction[]>([]);
  const pendingEntry = entries.find((e) => !e.action.fields) ?? entries.at(-1);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [permissionDenials, setPermissionDenials] = useState<PermissionDenial[]>([]);
  const [queued, setQueued] = useState<string | null>(null);
  // Read by send() and the end of a reply, both of which run outside a render.
  const queuedRef = useRef<string | null>(null);
  const streamingRef = useRef(false);
  const onQueueReturnedRef = useRef(onQueueReturned);

  // One id per mounted chat, sent on every turn so the server can group them (#11168).
  const [conversationId, setConversationId] = useState(
    () => stored?.conversationId ?? crypto.randomUUID()
  );
  // Identifies this chat to the store, which does not echo a save back to its saver.
  const [storeSource] = useState(() => ({}));
  // The messages last read from the store: saving them again would only echo.
  // Null after a reload that added notes, so the effect below keeps them.
  const syncedRef = useRef<ChatMessage[] | null>(
    reloadedPending ? null : (stored?.messages ?? null)
  );
  const ownsPendingRef = useRef(false);
  const syncedPendingRef = useRef(reloadedPending ? "" : (stored?.pending ?? []).join());

  const abortControllerRef = useRef<AbortController | null>(null);
  // A confirmed write in flight, here or in another chat with the same key.
  const confirmKey = storageKey ?? storeSource;
  const isConfirming = useSyncExternalStore(
    subscribeToConfirms,
    () => isConfirmInFlight(confirmKey),
    () => false
  );
  const getAccessTokenRef = useRef(getAccessToken);
  const streamRef = useRef(stream);
  const requestContextRef = useRef(requestContext);
  const messagesRef = useRef(messages);
  const entriesRef = useRef(entries);
  // Indexes of the replies that followed a saved write (each saved action's `after`).
  const savedAfterRef = useRef(new Set<number>());
  const lastRequestRef = useRef<{
    body: Record<string, unknown>;
    baseMessages: ChatMessage[];
  } | null>(null);

  useEffect(() => {
    getAccessTokenRef.current = getAccessToken;
  }, [getAccessToken]);

  useEffect(() => {
    streamRef.current = stream;
  }, [stream]);

  useEffect(() => {
    requestContextRef.current = requestContext;
  }, [requestContext]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    onQueueReturnedRef.current = onQueueReturned;
  }, [onQueueReturned]);

  // Keep settled turns only: a turn with no reply would restore as two user turns in a row.
  useEffect(() => {
    if (!storageKey || isStreaming) return;
    const settled = messages.slice(0, messages.map((m) => m.role).lastIndexOf("assistant") + 1);
    if (settled.length === 0) return;
    const pending = [...new Set(entries.map((e) => e.at))].filter((at) => at < settled.length);
    const pendingKey = pending.join();
    const messagesChanged = messages !== syncedRef.current;
    // A chat that has held no proposal leaves the marks to the chat that does.
    if (entries.length > 0) ownsPendingRef.current = true;
    if (!ownsPendingRef.current && !messagesChanged) return;
    if (!messagesChanged && pendingKey === syncedPendingRef.current) return;
    syncedRef.current = messages;
    syncedPendingRef.current = pendingKey;
    saveConversation(
      storageKey,
      { conversationId, messages: settled, pending },
      storeSource,
      messagesChanged
    );
  }, [storageKey, isStreaming, messages, entries, conversationId, storeSource]);

  const dropConversation = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    streamingRef.current = false;
    queuedRef.current = null;
    savedAfterRef.current = new Set();
    lastRequestRef.current = null;
    syncedRef.current = null;
    setQueued(null);
    setIsStreaming(false);
    setMessages([]);
    setEntries([]);
    setSaved([]);
    setError(null);
    setActiveTool(null);
    setPermissionDenials([]);
    setConversationId(crypto.randomUUID());
  }, []);

  // Another chat with the same key finished a turn or started over: show what it shows.
  useEffect(() => {
    if (!storageKey) return undefined;
    return subscribeToConversation(storageKey, storeSource, () => {
      const latest = loadConversation(storageKey);
      // Started over elsewhere: a reply in flight here belongs to the old conversation.
      if (latest === null) return dropConversation();
      // Otherwise a reply in flight here wins; its own save follows when it ends.
      if (streamingRef.current) return;
      const next = latest.messages;
      syncedRef.current = next;
      // A write still waiting here is dropped by the other chat's turn: say so on the
      // reply that proposed it, so the model's history learns the outcome.
      setMessages(
        entriesRef.current.reduce(
          (list, entry) => withNoteOnReply(list, entry.at, abandonNote(entry, t)),
          next
        )
      );
      setConversationId(latest.conversationId);
      setEntries([]);
      setSaved([]);
      setError(null);
    });
  }, [storageKey, storeSource, dropConversation, t]);

  // A chat that is gone sends nothing more. The reply in flight is left to finish:
  // aborting it could cancel a confirmed write.
  useEffect(
    () => () => {
      queuedRef.current = null;
    },
    []
  );

  const takeQueued = useCallback((): string | null => {
    const content = queuedRef.current;
    queuedRef.current = null;
    setQueued(null);
    return content;
  }, []);

  const returnQueued = useCallback(() => {
    const content = takeQueued();
    if (content !== null) onQueueReturnedRef.current?.(content);
  }, [takeQueued]);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  const streamRequestRef = useRef<
    | ((
        requestBody: Record<string, unknown>,
        baseMessages: ChatMessage[],
        watcher?: StreamWatcher,
        onReplyEnd?: () => void
      ) => Promise<void>)
    | null
  >(null);

  const streamRequest = useCallback(
    async (
      requestBody: Record<string, unknown>,
      baseMessages: ChatMessage[],
      watcher?: StreamWatcher,
      /** Called when this reply ends, before any message queued behind it is sent. */
      onReplyEnd?: () => void
    ): Promise<void> => {
      abortControllerRef.current?.abort();
      const context = requestContextRef.current;
      const body: Record<string, unknown> = { ...context, conversationId, ...requestBody };
      const controller = new AbortController();
      abortControllerRef.current = controller;

      // Never store actionConfirm for replay: the server's gate re-arms on any
      // body carrying it, so a retry() after a confirmed resend would execute
      // the write again. A retry re-asks the model; the gate holds the write
      // until the user confirms afresh.
      const { actionConfirm: _confirmed, ...replayBody } = body;
      // Without the confirmation the server appends, a confirm's messages can end on
      // a reply, which the model would continue. Replay from the last user turn.
      // Replies about writes that already saved stay, merged into one assistant turn.
      const lastUser = baseMessages.map((m) => m.role).lastIndexOf("user");
      const savedReplies = baseMessages
        .filter((m, i) => i > lastUser && savedAfterRef.current.has(i) && m.role === "assistant")
        .map((m) => toWireMessage(m).content);
      const replayMessages = [
        ...baseMessages.slice(0, lastUser + 1).map(toWireMessage),
        ...(savedReplies.length > 0
          ? [{ role: "assistant" as const, content: savedReplies.join("\n\n") }]
          : []),
      ];
      lastRequestRef.current = {
        body: _confirmed ? { ...replayBody, messages: replayMessages } : replayBody,
        baseMessages,
      };
      streamingRef.current = true;
      setIsStreaming(true);
      setError(null);
      setActiveTool(null);
      setPermissionDenials([]);

      let assistantContent = "";
      const elements: ChatMessageElement[] = [];
      const cards: ResourceCardData[] = [];
      const withExtras = (msg: ChatMessage): ChatMessage => ({
        ...msg,
        ...(elements.length > 0 ? { elements: [...elements] } : {}),
        ...(cards.length > 0 ? { cards: [...cards] } : {}),
      });
      const currentMessages = baseMessages;
      let proposedHere = false;
      // The conversation a queued message continues, set only by a clean reply.
      let queuedTurn: ChatMessage[] | null = null;
      // A turn that only proposes still needs a reply: notes about the write go
      // on it, and the server's model rejects an empty assistant message.
      const keepProposingTurn = () => {
        if (!proposedHere || assistantContent) return;
        setMessages([
          ...currentMessages,
          withExtras({ role: "assistant", content: t.actionProposed }),
        ]);
      };

      try {
        const token = await Promise.resolve(getAccessTokenRef.current());
        const lines = streamRef.current({
          url: api,
          body,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
        });

        for await (const raw of lines) {
          // Stopped or started over: a transport that keeps yielding must not write here.
          if (abortControllerRef.current !== controller) return;
          const line = raw as NDJSONLine;
          if (watcher?.onLine(line)) {
            // A re-ask keeps its first reply; any other proposal belongs to this one.
            // A proposal without fields has no errors to re-ask about.
            if (!line.fields || line.fields.every((f) => f.error === undefined)) {
              proposedHere = true;
            }
            continue;
          }
          const proposed = toPendingAction(line);
          if (proposed) {
            proposedHere = true;
            setEntries((prev) =>
              addPending(prev, { action: proposed, context, at: baseMessages.length })
            );
          } else if (line.type === "text" && line.content) {
            assistantContent += line.content;
            setMessages([
              ...currentMessages,
              withExtras({ role: "assistant", content: assistantContent }),
            ]);
          } else if (line.type === "element" && line.element) {
            elements.push(line.element);
            setMessages([
              ...currentMessages,
              withExtras({ role: "assistant", content: assistantContent }),
            ]);
          } else if (
            line.type === "resource_card" &&
            line.cardId &&
            line.toolName &&
            line.title &&
            Array.isArray(line.fields) &&
            line.fields.every(isFieldDescriptor)
          ) {
            cards.push({
              cardId: line.cardId,
              toolName: line.toolName,
              title: line.title,
              fields: line.fields,
            });
            setMessages([
              ...currentMessages,
              withExtras({ role: "assistant", content: assistantContent }),
            ]);
          } else if (line.type === "tool_status" && line.tool) {
            setActiveTool(line.status === "running" ? line.tool : null);
          } else if (line.type === "permission_denied" && line.toolName) {
            const denial: PermissionDenial = {
              toolName: line.toolName,
              reason: line.reason ?? t.notAllowed,
            };
            setPermissionDenials((prev) => [...prev, denial]);
          }
        }

        if (abortControllerRef.current === null) return;

        const replied = assistantContent !== "" || elements.length > 0 || cards.length > 0;
        const finalMessages = replied
          ? [...currentMessages, withExtras({ role: "assistant", content: assistantContent })]
          : currentMessages;
        if (replied) setMessages(finalMessages);
        keepProposingTurn();

        setActiveTool(null);
        // A queued message follows a reply only when nothing waits on the user: sending
        // past a proposed write would abandon a card they have not seen yet.
        const next = takeQueued();
        const blocked = !replied || proposedHere || entriesRef.current.length > 0;
        if (next !== null && blocked) onQueueReturnedRef.current?.(next);
        if (next !== null && !blocked) {
          queuedTurn = [...finalMessages, { role: "user", content: next }];
          // Streaming never pauses between the two turns, so keep the finished one now.
          if (storageKey) {
            saveConversation(storageKey, { conversationId, messages: finalMessages }, storeSource);
          }
        } else {
          streamingRef.current = false;
          setIsStreaming(false);
        }
      } catch (err) {
        // New chat dropped this conversation: nothing of it comes back.
        if (abortControllerRef.current === null) return;
        keepProposingTurn();
        // A stopped reply can end after the next one began: that one owns the state now.
        if (abortControllerRef.current !== controller) return;
        setActiveTool(null);
        streamingRef.current = false;
        setIsStreaming(false);
        returnQueued();
        if (err instanceof Error && err.name === "AbortError") return;

        const caughtError = err instanceof Error ? err : new Error(String(err));
        // A confirm reports on its own card: the global Retry would re-ask the model.
        if (!watcher) setError(caughtError);
      } finally {
        watcher?.onEnd();
        onReplyEnd?.();
      }

      if (queuedTurn) {
        setMessages(queuedTurn);
        await streamRequestRef.current?.({ messages: queuedTurn.map(toWireMessage) }, queuedTurn);
      }
    },
    [api, t, conversationId, takeQueued, returnQueued, storageKey, storeSource]
  );

  useEffect(() => {
    streamRequestRef.current = streamRequest;
  }, [streamRequest]);

  const send = useCallback(
    async (content: string): Promise<void> => {
      // Sending now would abort the reply in flight: hold the message until it finishes.
      if (streamingRef.current) {
        const joined = queuedRef.current === null ? content : `${queuedRef.current}\n${content}`;
        queuedRef.current = joined;
        setQueued(joined);
        return;
      }
      const userMessage: ChatMessage = { role: "user", content };
      // Typing past a pending write abandons it: record that on the reply that
      // proposed it, so the card never outlives its turn and the model hears the
      // outcome.
      const abandoned = entriesRef.current;
      if (abandoned.length > 0) setEntries([]);
      const base = abandoned.reduce(
        (list, entry) => withNoteOnReply(list, entry.at, abandonNote(entry, t)),
        messagesRef.current
      );
      const updatedMessages = [...base, userMessage];
      setMessages(updatedMessages);

      await streamRequest({ messages: updatedMessages.map(toWireMessage) }, updatedMessages);
    },
    [streamRequest, t]
  );

  /** Follows a confirmed proposal until the server says whether it was written. */
  const watchSave = useCallback(
    (entry: PendingEntry, confirmed: PendingAction, after: number): StreamWatcher => {
      const { actionId, toolName } = entry.action;
      let settled = false;
      return {
        onLine: (line) => {
          const proposed = toPendingAction(line);
          if (proposed) {
            // The same tool again with field errors is the re-ask for this card.
            const isReask =
              proposed.toolName === toolName && proposed.fields?.some((f) => f.error !== undefined);
            if (isReask) settled = true;
            // A re-ask stays an attempted write, on the reply that first proposed it.
            const next: PendingEntry = isReask
              ? { ...entry, action: proposed, attempted: confirmed, formError: undefined }
              : { action: proposed, context: entry.context, at: after };
            setEntries((prev) => {
              if (isReask) return replacePending(prev, actionId, next);
              return isAlreadyPending(prev, proposed) ? prev : addPending(prev, next);
            });
            return true;
          }
          const isSave =
            line.type === "tool_status" &&
            line.tool === toolName &&
            line.status === "complete" &&
            !line.failed;
          if (isSave && !settled && confirmed.fields) {
            settled = true;
            const action = { ...confirmed, fields: confirmed.fields };
            savedAfterRef.current = new Set([...savedAfterRef.current, after]);
            setSaved((prev) => [...prev, { action, after }]);
            setEntries((prev) => removePending(prev, actionId));
          }
          return false;
        },
        onEnd: () => {
          if (!settled) setEntries((prev) => withFormError(prev, actionId, t.actionNotSaved));
        },
      };
    },
    [t]
  );

  const confirmAction = useCallback(
    async (actionId?: string, values: Record<string, unknown> = {}): Promise<void> => {
      const current = entriesRef.current;
      const entry =
        actionId === undefined
          ? (current.find((e) => !e.action.fields) ?? current.at(-1))
          : current.find((e) => e.action.actionId === actionId);
      if (!entry) return;

      const confirmed = withValues(entry.action, values);
      const { toolName, toolInput } = confirmed;
      // A proposal card stays until the save is reported; the confirm bar closes now.
      setEntries((prev) =>
        confirmed.fields
          ? replacePending(prev, confirmed.actionId, {
              ...entry,
              attempted: confirmed,
              formError: undefined,
            })
          : removePending(prev, confirmed.actionId)
      );

      const currentMsgs = messagesRef.current;
      const endConfirm = beginConfirm(confirmKey);
      try {
        await streamRequest(
          {
            ...entry.context,
            messages: currentMsgs.map(toWireMessage),
            // The server executes exactly this toolName + toolInput (its confirmation
            // gate ignores the model's re-derived input), so send what the user saw.
            actionConfirm: { actionId: confirmed.actionId, toolName, toolInput },
          },
          currentMsgs,
          confirmed.fields ? watchSave(entry, confirmed, currentMsgs.length) : undefined,
          endConfirm
        );
      } finally {
        // Already ended with the reply; this covers a request that threw before it began.
        endConfirm();
      }
    },
    [streamRequest, watchSave, confirmKey]
  );

  const cancelAction = useCallback(
    (actionId?: string) => {
      const current = entriesRef.current;
      const entry =
        actionId === undefined
          ? (current.find((e) => !e.action.fields) ?? current.at(-1))
          : current.find((e) => e.action.actionId === actionId);
      if (!entry) return;
      setEntries((prev) => removePending(prev, entry.action.actionId));
      // Mark the proposing reply, so the UI and the next request both say so.
      setMessages((prev) => withNoteOnReply(prev, entry.at, abandonNote(entry, t)));
    },
    [t]
  );

  const stop = useCallback(() => {
    abortControllerRef.current?.abort();
    streamingRef.current = false;
    setIsStreaming(false);
    returnQueued();
  }, [returnQueued]);

  const reset = useCallback(() => {
    if (isConfirmInFlight(confirmKey)) return;
    dropConversation();
    if (storageKey) clearConversation(storageKey, storeSource);
  }, [dropConversation, storageKey, storeSource, confirmKey]);

  const retry = useCallback(async (): Promise<void> => {
    const last = lastRequestRef.current;
    if (!last) return;
    // The replayed request proposes again. An attempted write stays: it may have run.
    setEntries((prev) => prev.filter((e) => e.attempted));
    await streamRequest(last.body, last.baseMessages);
  }, [streamRequest]);

  return {
    messages,
    isStreaming,
    error,
    pendingAction: pendingEntry?.action ?? null,
    proposals: entries.filter((e) => e.action.fields),
    saved,
    queued,
    activeTool,
    permissionDenials,
    send,
    stop,
    retry,
    isConfirming,
    reset,
    confirmAction,
    cancelAction,
  };
}
