import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import type {
  ChatMessage,
  ChatMemoryUpdate,
  ChatMessageElement,
  ChatSource,
  ChatNavigation,
  ChatQuestion,
  FieldDescriptor,
  PendingAction,
  RemoteChatPage,
  ResourceCardData,
} from "./types.js";
import { useAgentProgress, usePlanAnswer } from "./agentSteps.js";
import {
  abandonNote,
  addPending,
  isAlreadyPending,
  pendingMarks,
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
  claimConversation,
  clearConversation,
  hasLiveChat,
  hasOtherLiveChat,
  isConfirmInFlight,
  isConfirmingElsewhere as isConfirmingFromElsewhere,
  loadConversation,
  saveConversation,
  subscribeToConfirms,
  subscribeToConversation,
} from "./conversationStore.js";
import { fromRemote, mergeUnsynced, sentStates } from "./remoteConversation.js";
import { createRemoteSync, type RemoteSync } from "./remoteSync.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

export type {
  ChatMessage,
  ChatMessageElement,
  ChatSource,
  FieldDescriptor,
  PendingAction,
  PermissionDenial,
};

import {
  toPendingAction,
  toWireMessage,
  toFollowUps,
  toMemoryUpdate,
  toNavigation,
  toQuestion,
  isFieldDescriptor,
  isSaveReport,
  mergeSources,
  type NDJSONLine,
  type StreamWatcher,
  type PermissionDenial,
  type ChatStreamRequest,
  type ChatStreamFn,
  type UseChatStreamOptions,
  type UseChatStreamReturn,
} from "./chatStreamWire.js";
export type { ChatStreamRequest, ChatStreamFn, UseChatStreamOptions, UseChatStreamReturn };

/** How often a chat looks for turns another tab or device stored. */
const REFRESH_MS = 15_000;

export function useChatStream({
  api,
  stream,
  getAccessToken,
  requestContext,
  onQueueReturned,
  storageKey,
  remote,
}: UseChatStreamOptions): UseChatStreamReturn {
  const { messages: t } = useRialtoLocale();
  const [stored] = useState(() => (storageKey ? loadConversation(storageKey) : null));
  // After a reload the cards are gone: say on each reply that proposed a write how it was
  // left. Another mounted chat still shows them, so leave those replies alone. So does a
  // confirmed write still in flight: the chat that sent it says how it went when it ends.
  const [reloadedNotes] = useState(() => {
    if (!storageKey || hasLiveChat(storageKey) || isConfirmInFlight(storageKey)) return null;
    const notes = [
      ...(stored?.pending ?? []).map((at) => ({ at, note: t.actionCancelled })),
      ...(stored?.unconfirmed ?? []).map((at) => ({ at, note: t.actionNotSaved })),
    ];
    return notes.length > 0 ? notes : null;
  });
  const [messages, setMessagesState] = useState<ChatMessage[]>(() =>
    (reloadedNotes ?? []).reduce(
      (list, { at, note }) => withNoteOnReply(list, at, note),
      stored?.messages ?? []
    )
  );
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [entries, setEntriesState] = useState<PendingEntry[]>([]);
  const [saved, setSaved] = useState<SavedAction[]>([]);
  const pendingEntry = entries.find((e) => !e.action.fields) ?? entries.at(-1);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const { activity, plan, setPlan, clearAgent, beginAgent, observeAgent, endAgent } =
    useAgentProgress();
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
  // The host's stored copy, read through a ref so a new adapter object (a refreshed token) is used.
  const remoteRef = useRef(remote);
  const conversationIdRef = useRef(conversationId);
  const tRef = useRef(t);
  // Replies whose confirmed write was reported saved: the stored copy records it.
  const confirmedAtRef = useRef(new Set<number>());
  const earliestRef = useRef(0);
  const loadingEarlierRef = useRef(false);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [isLoadingEarlier, setIsLoadingEarlier] = useState(false);
  const [sync] = useState<RemoteSync | null>(() =>
    remote && storageKey
      ? createRemoteSync(
          remote,
          stored?.remoteId,
          (id) => {
            const kept = loadConversation(storageKey);
            if (kept) saveConversation(storageKey, { ...kept, remoteId: id }, {}, false);
          },
          {
            syncedThrough: stored?.syncedThrough,
            onSynced: (key) => {
              const kept = loadConversation(storageKey);
              if (kept) saveConversation(storageKey, { ...kept, syncedThrough: key }, {}, false);
            },
          }
        )
      : null
  );
  // What this chat showed when it mounted: a stored copy that arrives later only replaces that.
  const initialMessagesRef = useRef(messages);
  // The messages last read from the store: saving them again would only echo.
  // Null after a reload that added notes, so the effect below keeps them.
  const syncedRef = useRef<ChatMessage[] | null>(reloadedNotes ? null : (stored?.messages ?? null));
  const ownsPendingRef = useRef(false);
  const ownConfirmRef = useRef(false);
  // The marks this chat itself last wrote; stored marks that differ are another chat's.
  const ownMarksRef = useRef(JSON.stringify({ pending: [], unconfirmed: [] }));

  const abortControllerRef = useRef<AbortController | null>(null);
  // A confirmed write in flight, here or in another chat with the same key.
  const confirmKey = storageKey ?? storeSource;
  const isConfirming = useSyncExternalStore(
    subscribeToConfirms,
    () => isConfirmInFlight(confirmKey),
    () => false
  );
  const isConfirmingElsewhere = useSyncExternalStore(
    subscribeToConfirms,
    () => isConfirmingFromElsewhere(confirmKey, storeSource),
    () => false
  );
  const getAccessTokenRef = useRef(getAccessToken);
  const streamRef = useRef(stream);
  const requestContextRef = useRef(requestContext);
  // Written with the state, not after a render: what is stored is read from these.
  const messagesRef = useRef(messages);
  const entriesRef = useRef(entries);
  // How many stored turns this chat has seen: any beyond that came from another chat.
  const knownRef = useRef(stored?.messages.length ?? 0);
  const setMessages = useCallback((next: SetStateAction<ChatMessage[]>) => {
    messagesRef.current = typeof next === "function" ? next(messagesRef.current) : next;
    setMessagesState(messagesRef.current);
  }, []);
  const setEntries = useCallback((next: SetStateAction<PendingEntry[]>) => {
    entriesRef.current = typeof next === "function" ? next(entriesRef.current) : next;
    setEntriesState(entriesRef.current);
  }, []);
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
    remoteRef.current = remote;
    if (remote) sync?.use(remote);
  }, [remote, sync]);

  useEffect(() => {
    conversationIdRef.current = conversationId;
    tRef.current = t;
  }, [conversationId, t]);

  useEffect(() => {
    streamRef.current = stream;
  }, [stream]);

  useEffect(() => {
    requestContextRef.current = requestContext;
  }, [requestContext]);

  useEffect(() => {
    onQueueReturnedRef.current = onQueueReturned;
  }, [onQueueReturned]);

  /** Puts turns another chat saved meanwhile ahead of this chat's own newer ones. */
  const takeIn = useCallback(
    (theirs: ChatMessage[]) => {
      const from = knownRef.current;
      const shift = (index: number) => (index < from ? index : index + theirs.length);
      const mine = messagesRef.current;
      const merged = [...mine.slice(0, from), ...theirs, ...mine.slice(from)];
      setMessages(merged);
      setEntries((prev) => prev.map((e) => ({ ...e, at: shift(e.at) })));
      setSaved((prev) => prev.map((s) => ({ ...s, after: shift(s.after - 1) + 1 })));
      savedAfterRef.current = new Set([...savedAfterRef.current].map(shift));
      // A retry must not replay the history from before their turns.
      const last = lastRequestRef.current;
      if (last) {
        const base = merged.slice(0, merged.map((m) => m.role).lastIndexOf("user") + 1);
        lastRequestRef.current = {
          body: { ...last.body, messages: base.map(toWireMessage) },
          baseMessages: base,
        };
      }
    },
    [setMessages, setEntries]
  );

  // Keep settled turns only: a turn with no reply would restore as two user turns in a row.
  const persist = useCallback(
    (id: string) => {
      if (!storageKey) return;
      const latest = loadConversation(storageKey);
      // Cleared or replaced since this chat's turn began: never bring it back.
      if (latest?.conversationId !== id) return;
      const theirs = latest.messages.slice(knownRef.current);
      if (theirs.length > 0) takeIn(theirs);
      const all = messagesRef.current;
      const settled = all.slice(0, all.map((m) => m.role).lastIndexOf("assistant") + 1);
      if (settled.length === 0) return;
      void sync?.push({
        messages: settled,
        marks: pendingMarks(entriesRef.current, settled.length),
        entries: entriesRef.current,
        saved: confirmedAtRef.current,
      });
      // A chat with no proposal keeps marks it did not write itself while another chat
      // holds the key or has a confirmed write in flight; its own old marks are cleared.
      const othersMarks =
        entriesRef.current.length === 0 &&
        JSON.stringify({
          pending: latest.pending ?? [],
          unconfirmed: latest.unconfirmed ?? [],
        }) !== ownMarksRef.current &&
        (hasOtherLiveChat(storageKey, storeSource) ||
          (isConfirmInFlight(storageKey) && !ownConfirmRef.current));
      const marks = othersMarks
        ? {
            ...(latest.pending ? { pending: latest.pending } : {}),
            ...(latest.unconfirmed ? { unconfirmed: latest.unconfirmed } : {}),
          }
        : pendingMarks(entriesRef.current, settled.length);
      const pendingKey = JSON.stringify(marks);
      const messagesChanged = all !== syncedRef.current;
      // A chat that has held no proposal leaves the marks to the chat that does.
      if (entriesRef.current.length > 0) ownsPendingRef.current = true;
      if (!ownsPendingRef.current && !messagesChanged) return;
      if (!messagesChanged && (othersMarks || pendingKey === ownMarksRef.current)) return;
      syncedRef.current = all;
      // Marks kept for another chat never become this chat's own: a later save would clear them.
      if (!othersMarks) ownMarksRef.current = pendingKey;
      knownRef.current = settled.length;
      saveConversation(
        storageKey,
        {
          conversationId: id,
          messages: settled,
          ...marks,
          ...(sync?.remoteId() ? { remoteId: sync.remoteId() } : {}),
          ...(sync?.syncedThrough() ? { syncedThrough: sync.syncedThrough() } : {}),
        },
        storeSource,
        messagesChanged
      );
    },
    [storageKey, storeSource, takeIn, sync]
  );

  useEffect(() => {
    if (!isStreaming) persist(conversationId);
  }, [isStreaming, messages, entries, conversationId, persist]);

  const dropConversation = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    streamingRef.current = false;
    queuedRef.current = null;
    savedAfterRef.current = new Set();
    lastRequestRef.current = null;
    syncedRef.current = null;
    knownRef.current = 0;
    ownMarksRef.current = JSON.stringify({ pending: [], unconfirmed: [] });
    sync?.reset();
    confirmedAtRef.current = new Set();
    earliestRef.current = 0;
    setHasEarlier(false);
    setQueued(null);
    setIsStreaming(false);
    setMessages([]);
    setEntries([]);
    setSaved([]);
    setError(null);
    setActiveTool(null);
    clearAgent();
    setPermissionDenials([]);
    setConversationId(crypto.randomUUID());
  }, [setMessages, setEntries, clearAgent, sync]);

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
      knownRef.current = next.length;
      // A write still waiting here is dropped by the other chat's turn: say so on the
      // reply that proposed it, so the model's history learns the outcome.
      setMessages(
        entriesRef.current.reduce(
          (list, entry) => withNoteOnReply(list, entry.at, abandonNote(entry, t)),
          next
        )
      );
      setConversationId(latest.conversationId);
      if (latest.remoteId !== sync?.remoteId()) sync?.reset(latest.remoteId);
      setEntries([]);
      setSaved([]);
      setError(null);
    });
  }, [storageKey, storeSource, dropConversation, t, setMessages, setEntries, sync]);

  /** Shows a page of the stored copy: the tab copy is replaced by it, plus any message only it has. */
  const applyStoredPage = useCallback(
    (page: RemoteChatPage) => {
      // Something happened here since mounting: this chat's own state wins, and syncs itself.
      if (!storageKey || streamingRef.current || messagesRef.current !== initialMessagesRef.current)
        return;
      const { messages: shown, entries: resumed } = fromRemote(page.messages, tRef.current);
      const merged = mergeUnsynced(shown, stored?.messages ?? [], stored?.syncedThrough);
      const marks = pendingMarks(resumed, merged.length);
      sync?.reset(page.conversationId);
      sync?.seed(sentStates(page.messages));
      sync?.markSynced(page.messages.at(-1)?.key);
      earliestRef.current = page.messages[0]?.position ?? 0;
      setHasEarlier(earliestRef.current > 0);
      syncedRef.current = merged;
      knownRef.current = merged.length;
      ownMarksRef.current = JSON.stringify(marks);
      ownsPendingRef.current = resumed.length > 0;
      setMessages(merged);
      setEntries(resumed);
      saveConversation(
        storageKey,
        {
          conversationId: conversationIdRef.current,
          remoteId: page.conversationId,
          ...(page.messages.at(-1) ? { syncedThrough: page.messages.at(-1)!.key } : {}),
          messages: merged,
          ...marks,
        },
        storeSource
      );
    },
    [storageKey, stored, storeSource, sync, setMessages, setEntries]
  );

  // A tab with no conversation of its own, or one the stored copy already knows, reads it.
  // A tab holding text the stored copy never saw keeps it, and writes it through.
  const hasRemote = sync !== null;
  useEffect(() => {
    if (!hasRemote || (stored && stored.messages.length > 0 && !stored.remoteId)) return undefined;
    let current = true;
    remoteRef.current?.load(stored?.remoteId).then(
      (page) => {
        if (current && page) applyStoredPage(page);
      },
      () => {
        // Offline or signed out: the tab copy stands.
      }
    );
    return () => {
      current = false;
    };
  }, [hasRemote, stored, applyStoredPage]);

  /** Shows turns another tab or device stored since this chat last looked. */
  const refreshFromRemote = useCallback(async (): Promise<void> => {
    const id = sync?.remoteId();
    const busy = () =>
      streamingRef.current || entriesRef.current.length > 0 || isConfirmInFlight(confirmKey);
    if (!id || !storageKey || document.visibilityState !== "visible" || busy()) return;
    let page: RemoteChatPage | null | undefined;
    try {
      page = await remoteRef.current?.load(id);
    } catch {
      return;
    }
    // Something began meanwhile: this chat's own turn wins, and the next look follows it.
    if (!page || busy() || sync?.remoteId() !== id) return;
    const local = messagesRef.current;
    const { messages: shown } = fromRemote(page.messages, tRef.current);
    const merged = mergeUnsynced(shown, local, sync.syncedThrough());
    // Only turns added after this chat's last one: anything else would move what is on screen.
    const appends = local.every((m, i) => m.key !== undefined && m.key === merged[i]?.key);
    if (!appends || merged.length === local.length) return;
    const next = [...local, ...merged.slice(local.length)];
    // A proposal another tab holds stays with that tab: no card here, and nothing to change.
    sync.seed(
      sentStates(page.messages).map((s) =>
        s.proposal === "pending" ? { ...s, proposal: null } : s
      )
    );
    sync.markSynced(page.messages.at(-1)?.key);
    syncedRef.current = next;
    knownRef.current = next.length;
    setMessages(next);
    const kept = loadConversation(storageKey);
    if (kept) {
      saveConversation(
        storageKey,
        {
          ...kept,
          messages: next,
          ...(page.messages.at(-1) ? { syncedThrough: page.messages.at(-1)!.key } : {}),
        },
        storeSource
      );
    }
  }, [sync, storageKey, storeSource, confirmKey, setMessages]);

  useEffect(() => {
    if (!hasRemote) return undefined;
    const timer = setInterval(() => void refreshFromRemote(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasRemote, refreshFromRemote]);

  const loadEarlier = useCallback(async (): Promise<void> => {
    const id = sync?.remoteId();
    if (!id || earliestRef.current <= 0 || loadingEarlierRef.current) return;
    loadingEarlierRef.current = true;
    setIsLoadingEarlier(true);
    try {
      const page = await remoteRef.current?.loadEarlier(id, earliestRef.current);
      // Started over or switched while it loaded: these belong to another conversation.
      if (!page || sync?.remoteId() !== id) return;
      const known = new Set(messagesRef.current.map((m) => m.key));
      const { messages: older, entries: resumed } = fromRemote(
        page.messages.filter((m) => !known.has(m.key)),
        tRef.current
      );
      const by = older.length;
      const shift = (index: number) => index + by;
      sync?.seed(sentStates(page.messages));
      earliestRef.current = page.messages[0]?.position ?? 0;
      setHasEarlier(earliestRef.current > 0);
      knownRef.current += by;
      savedAfterRef.current = new Set([...savedAfterRef.current].map(shift));
      confirmedAtRef.current = new Set([...confirmedAtRef.current].map(shift));
      setMessages((prev) => [...older, ...prev]);
      setEntries((prev) => [...resumed, ...prev.map((e) => ({ ...e, at: shift(e.at) }))]);
      setSaved((prev) => prev.map((s) => ({ ...s, after: shift(s.after) })));
    } catch {
      // The earlier messages stay on the server: asking again retries.
      return;
    } finally {
      loadingEarlierRef.current = false;
      setIsLoadingEarlier(false);
    }
  }, [sync, setMessages, setEntries]);

  // A chat that is gone sends nothing more. The reply in flight is left to finish:
  // aborting it could cancel a confirmed write. It saves itself when it ends.
  const goneRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      queuedRef.current = null;
    };
  }, []);

  /** Saves the reply of a chat that is gone: no render follows, so no effect will. */
  const persistGone = useCallback(
    (id: string) => {
      // Its cards went with it, so each proposing reply says how its write was left.
      const left = entriesRef.current;
      setMessages((prev) =>
        left.reduce((list, entry) => withNoteOnReply(list, entry.at, abandonNote(entry, t)), prev)
      );
      setEntries([]);
      persist(id);
    },
    [persist, t, setMessages, setEntries]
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

  const newUserMessage = useCallback(
    (content: string): ChatMessage => ({
      role: "user",
      content,
      ...(remoteRef.current ? { key: crypto.randomUUID() } : {}),
    }),
    []
  );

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
      const turnId = storageKey
        ? claimConversation(storageKey, conversationId, storeSource)
        : conversationId;
      if (turnId !== conversationId) setConversationId(turnId);
      const body: Record<string, unknown> = {
        ...context,
        ...requestBody,
        conversationId: sync?.remoteId() ?? turnId,
      };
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
      beginAgent();
      setPermissionDenials([]);

      let assistantContent = "";
      const elements: ChatMessageElement[] = [];
      const cards: ResourceCardData[] = [];
      let traceId: string | undefined;
      let sources: ChatSource[] = [];
      let followUps: string[] = [];
      let question: ChatQuestion | undefined;
      let navigation: ChatNavigation | undefined;
      const memoryUpdates: ChatMemoryUpdate[] = [];
      // With a stored copy, each message carries the key it is stored under.
      const replyKey = remoteRef.current ? crypto.randomUUID() : undefined;
      const withExtras = (msg: ChatMessage): ChatMessage => ({
        ...msg,
        ...(replyKey ? { key: replyKey } : {}),
        ...(traceId ? { traceId } : {}),
        ...(sources.length > 0 ? { sources: [...sources] } : {}),
        ...(elements.length > 0 ? { elements: [...elements] } : {}),
        ...(cards.length > 0 ? { cards: [...cards] } : {}),
        ...(followUps.length > 0 ? { followUps } : {}),
        ...(question ? { question } : {}),
        ...(navigation ? { navigation } : {}),
        ...(memoryUpdates.length > 0 ? { memoryUpdates: [...memoryUpdates] } : {}),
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
        const [token, ensuredRemoteId] = await Promise.all([
          Promise.resolve(getAccessTokenRef.current()),
          sync ? sync.ensureId() : Promise.resolve(undefined),
        ]);
        if (abortControllerRef.current !== controller) return;
        const wireConversationId = ensuredRemoteId ?? turnId;
        const wireBody =
          body.conversationId === wireConversationId
            ? body
            : { ...body, conversationId: wireConversationId };
        const lines = streamRef.current({
          url: api,
          body: wireBody,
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
          if (Array.isArray(line.sources)) sources = mergeSources(sources, line.sources);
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
          } else if (line.type === "sources") {
            setMessages([
              ...currentMessages,
              withExtras({ role: "assistant", content: assistantContent }),
            ]);
          } else if (line.type === "suggestions" || line.type === "question") {
            // Empty or malformed lines change nothing; a later question replaces an earlier one.
            if (line.type === "suggestions") followUps = toFollowUps(line);
            else question = toQuestion(line) ?? question;
            if (followUps.length > 0 || question) {
              setMessages([
                ...currentMessages,
                withExtras({ role: "assistant", content: assistantContent }),
              ]);
            }
          } else if (line.type === "navigation") {
            // A later button replaces an earlier one; a malformed line changes nothing.
            const next = toNavigation(line);
            if (next) {
              navigation = next;
              setMessages([
                ...currentMessages,
                withExtras({ role: "assistant", content: assistantContent }),
              ]);
            }
          } else if (line.type === "memory_updated") {
            const update = toMemoryUpdate(line);
            if (update) {
              memoryUpdates.push(update);
              setMessages([
                ...currentMessages,
                withExtras({ role: "assistant", content: assistantContent }),
              ]);
            }
          } else if (line.type === "trace" && line.traceId) {
            traceId = line.traceId;
          } else if (line.type === "tool_status" && line.tool) {
            setActiveTool(line.status === "running" ? line.tool : null);
            observeAgent(line);
          } else if (line.type === "plan") {
            observeAgent(line);
          } else if (line.type === "permission_denied" && line.toolName) {
            const denial: PermissionDenial = {
              toolName: line.toolName,
              reason: line.reason ?? t.notAllowed,
            };
            setPermissionDenials((prev) => [...prev, denial]);
          }
        }

        if (abortControllerRef.current === null) return;

        const replied =
          assistantContent !== "" ||
          elements.length > 0 ||
          cards.length > 0 ||
          followUps.length > 0 ||
          !!question ||
          !!navigation ||
          memoryUpdates.length > 0;
        const finalMessages = replied
          ? [...currentMessages, withExtras({ role: "assistant", content: assistantContent })]
          : currentMessages;
        if (replied) setMessages(finalMessages);
        keepProposingTurn();

        setActiveTool(null);
        endAgent(true);
        // A queued message follows a reply only when nothing waits on the user: sending
        // past a proposed write would abandon a card they have not seen yet.
        const next = takeQueued();
        const blocked =
          !replied ||
          proposedHere ||
          entriesRef.current.length > 0 ||
          isConfirmingFromElsewhere(confirmKey, storeSource);
        if (next !== null && blocked) onQueueReturnedRef.current?.(next);
        if (next !== null && !blocked) {
          // Streaming never pauses between the two turns, so keep the finished one now.
          persist(turnId);
          queuedTurn = [...messagesRef.current, newUserMessage(next)];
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
        endAgent(false);
        streamingRef.current = false;
        setIsStreaming(false);
        returnQueued();
        if (err instanceof Error && err.name === "AbortError") return;

        const caughtError = err instanceof Error ? err : new Error(String(err));
        // A confirm reports on its own card: the global Retry would re-ask the model.
        if (!watcher?.reportsOnCard) setError(caughtError);
      } finally {
        watcher?.onEnd();
        if (goneRef.current) persistGone(turnId);
        onReplyEnd?.();
      }

      if (queuedTurn) {
        setMessages(queuedTurn);
        await streamRequestRef.current?.({ messages: queuedTurn.map(toWireMessage) }, queuedTurn);
      }
    },
    [
      api,
      t,
      conversationId,
      takeQueued,
      returnQueued,
      storageKey,
      storeSource,
      confirmKey,
      sync,
      persist,
      persistGone,
      newUserMessage,
      setMessages,
      setEntries,
      beginAgent,
      observeAgent,
      endAgent,
    ]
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
      // Another chat's write has not reported: this turn's history would not have it.
      if (isConfirmingFromElsewhere(confirmKey, storeSource)) {
        onQueueReturnedRef.current?.(content);
        return;
      }
      const userMessage = newUserMessage(content);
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
    [streamRequest, t, newUserMessage, setMessages, setEntries, confirmKey, storeSource]
  );

  const steer = useCallback(
    async (content: string): Promise<void> => {
      if (!streamingRef.current) {
        await send(content);
        return;
      }
      // Never abort a confirmed write in flight; queue the note behind it instead.
      if (ownConfirmRef.current || isConfirmingFromElsewhere(confirmKey, storeSource)) {
        await send(content);
        return;
      }
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      streamingRef.current = false;
      setIsStreaming(false);
      setActiveTool(null);
      endAgent(false);
      returnQueued();

      const abandoned = entriesRef.current;
      if (abandoned.length > 0) setEntries([]);
      const base = abandoned.reduce(
        (list, entry) => withNoteOnReply(list, entry.at, abandonNote(entry, t)),
        messagesRef.current
      );
      // Preserve strict user/assistant alternation when aborting before any assistant chunk arrives.
      const last = base.at(-1);
      const updatedMessages: ChatMessage[] =
        last?.role === "user"
          ? [...base.slice(0, -1), { ...last, content: `${last.content}\n\n${content}` }]
          : [...base, newUserMessage(content)];
      setMessages(updatedMessages);

      await streamRequest({ messages: updatedMessages.map(toWireMessage) }, updatedMessages);
    },
    [
      send,
      confirmKey,
      storeSource,
      endAgent,
      returnQueued,
      t,
      newUserMessage,
      setMessages,
      setEntries,
      streamRequest,
    ]
  );

  const answerPlan = usePlanAnswer(plan, setPlan, send);

  /** Follows a confirmed proposal until the server says whether it was written. */
  const watchSave = useCallback(
    (entry: PendingEntry, confirmed: PendingAction, after: number): StreamWatcher => {
      const { actionId, toolName } = entry.action;
      let settled = false;
      return {
        reportsOnCard: true,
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
          if (
            line.type === "tool_status" &&
            line.tool === toolName &&
            line.failed &&
            line.wontResend
          ) {
            setEntries((prev) =>
              prev.map((e) => (e.action.actionId === actionId ? { ...e, wontResend: true } : e))
            );
          }
          if (isSaveReport(line, toolName) && !settled && confirmed.fields) {
            settled = true;
            const action = { ...confirmed, fields: confirmed.fields };
            savedAfterRef.current = new Set([...savedAfterRef.current, after]);
            confirmedAtRef.current = new Set([...confirmedAtRef.current, entry.at]);
            const undoableUntil =
              typeof line.undoableUntil === "string" ? line.undoableUntil : undefined;
            setSaved((prev) => [
              ...prev,
              { action, after, ...(undoableUntil ? { undoableUntil } : {}) },
            ]);
            setEntries((prev) => removePending(prev, actionId));
          }
          return false;
        },
        onEnd: () => {
          if (!settled) setEntries((prev) => withFormError(prev, actionId, t.actionNotSaved));
        },
      };
    },
    [t, setEntries]
  );

  /** A confirm-bar write has no card: once its chat is gone, only a note can say it failed. */
  const watchBarSave = useCallback(
    (entry: PendingEntry, confirmed: PendingAction): StreamWatcher => {
      let saved = false;
      return {
        onLine: (line) => {
          saved ||= !line.pending && isSaveReport(line, confirmed.toolName);
          return false;
        },
        onEnd: () => {
          if (saved) confirmedAtRef.current = new Set([...confirmedAtRef.current, entry.at]);
          // Back on the list, for persistGone to note on the reply that proposed it.
          if (!saved && goneRef.current) {
            setEntries((prev) => [...prev, { ...entry, attempted: confirmed }]);
          }
        },
      };
    },
    [setEntries]
  );

  const confirmAction = useCallback(
    async (actionId?: string, values: Record<string, unknown> = {}): Promise<void> => {
      // A new request aborts the one in flight, which may be a write: the card waits.
      if (streamingRef.current || isConfirmingFromElsewhere(confirmKey, storeSource)) return;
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
      let held: Promise<boolean> | undefined;
      // The write may run from here on: a reload mid-reply must not read it as cancelled.
      const kept = storageKey ? loadConversation(storageKey) : null;
      if (storageKey && kept) {
        const others = removePending(entriesRef.current, confirmed.actionId);
        const marks = pendingMarks(
          [...others, { ...entry, attempted: confirmed }],
          kept.messages.length
        );
        saveConversation(storageKey, { ...kept, ...marks }, storeSource, false);
        ownMarksRef.current = JSON.stringify(marks);
        // The stored copy must hold "unconfirmed" before the write can run (below).
        held = sync?.push({
          messages: kept.messages,
          marks,
          entries: [...others, { ...entry, attempted: confirmed }],
          saved: confirmedAtRef.current,
        });
      }
      const endConfirm = beginConfirm(confirmKey, storeSource);
      ownConfirmRef.current = true;
      try {
        // A reload or another device must never offer this write again once it may have run.
        // If the stored copy cannot be told, it is not sent: the card says so, and Confirm stays.
        if (held && !(await held)) {
          setEntries((prev) =>
            confirmed.fields
              ? withFormError(prev, confirmed.actionId, t.actionNotSaved)
              : addPending(prev, { ...entry, attempted: confirmed, formError: t.actionNotSaved })
          );
          return;
        }
        await streamRequest(
          {
            ...entry.context,
            messages: currentMsgs.map(toWireMessage),
            // The server executes exactly this toolName + toolInput (its confirmation
            // gate ignores the model's re-derived input), so send what the user saw.
            actionConfirm: { actionId: confirmed.actionId, toolName, toolInput },
          },
          currentMsgs,
          confirmed.fields
            ? watchSave(entry, confirmed, currentMsgs.length)
            : watchBarSave(entry, confirmed),
          endConfirm
        );
      } finally {
        // Already ended with the reply; this covers a request that threw before it began.
        endConfirm();
        ownConfirmRef.current = false;
      }
    },
    [
      streamRequest,
      watchSave,
      watchBarSave,
      confirmKey,
      storageKey,
      storeSource,
      setEntries,
      sync,
      t,
    ]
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
    [t, setMessages, setEntries]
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
    if (!last || isConfirmingFromElsewhere(confirmKey, storeSource)) return;
    // The replayed request proposes again. An attempted write stays: it may have run.
    setEntries((prev) => prev.filter((e) => e.attempted));
    await streamRequest(last.body, last.baseMessages);
  }, [streamRequest, setEntries, confirmKey, storeSource]);

  return {
    messages,
    isStreaming,
    error,
    pendingAction: pendingEntry?.action ?? null,
    proposals: entries.filter((e) => e.action.fields),
    saved,
    queued,
    activeTool,
    activity,
    plan,
    answerPlan,
    permissionDenials,
    send,
    steer,
    stop,
    retry,
    isConfirming,
    isConfirmingElsewhere,
    reset,
    confirmAction,
    cancelAction,
    hasEarlier,
    isLoadingEarlier,
    loadEarlier,
  };
}
