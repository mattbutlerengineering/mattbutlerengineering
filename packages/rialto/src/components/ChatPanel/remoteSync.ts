import type { ChatMessage, ChatRemote, SentState } from "./types.js";
import type { PendingEntry } from "./pendingActions.js";
import { toToolState } from "./remoteConversation.js";

type Proposal = SentState["proposal"];

export interface SyncInput {
  /** The settled messages of the tab copy, oldest first. */
  messages: readonly ChatMessage[];
  marks: { pending: readonly number[]; unconfirmed: readonly number[] };
  entries: readonly PendingEntry[];
  /** Indexes of the replies whose confirmed write was reported saved. */
  saved: ReadonlySet<number>;
}

export interface RemoteSync {
  /**
   * Queues what the stored copy lacks. Never rejects: resolves true when the stored copy
   * holds everything in `input`, false when something failed (the next push retries).
   */
  push: (input: SyncInput) => Promise<boolean>;
  /** The key of the last message known to be stored: later ones may exist only in this tab. */
  syncedThrough: () => string | undefined;
  /** Records that the stored copy holds everything up to and including `key` (after loading it). */
  markSynced: (key: string | undefined) => void;
  /** Records what the stored copy already holds (after loading it). */
  seed: (states: readonly SentState[]) => void;
  /** The stored conversation this follows, once there is one. */
  remoteId: () => string | undefined;
  /** Ensures a stored conversation exists before a turn starts; resolves undefined on failure. */
  ensureId: () => Promise<string | undefined>;
  /** Uses `next` from now on: the host may hand a new adapter (a refreshed token). */
  use: (next: ChatRemote) => void;
  /** Follows another conversation (the tab started over, or took one from another chat). */
  reset: (remoteId?: string) => void;
}

function wantedProposal(input: SyncInput, at: number): Proposal {
  if (input.marks.unconfirmed.includes(at)) return "unconfirmed";
  return input.marks.pending.includes(at) ? "pending" : null;
}

/**
 * Writes the tab copy through to the stored copy, one request at a time and in order.
 * Messages go by their idempotency key, so a retry or a double push stores one. The tab
 * copy is never touched here: a failure leaves it as the only copy until the next push.
 */
export function createRemoteSync(
  initialRemote: ChatRemote,
  initialRemoteId: string | undefined,
  onRemoteId: (id: string) => void,
  options: { syncedThrough?: string; onSynced?: (key: string) => void } = {}
): RemoteSync {
  let through = options.syncedThrough;
  let remote = initialRemote;
  let remoteId = initialRemoteId;
  let sent = new Map<string, SentState>();
  let chain: Promise<void> = Promise.resolve();
  // Bumped by reset: work queued for the old conversation must not write into the new one.
  let epoch = 0;
  let pendingCreate: Promise<string> | null = null;

  async function ensureRemoteId(mine = epoch): Promise<string> {
    if (remoteId) return remoteId;
    if (!pendingCreate) {
      pendingCreate = remote.create().then(
        (created) => {
          pendingCreate = null;
          if (mine === epoch) {
            remoteId = created;
            onRemoteId(created);
          }
          return created;
        },
        (err) => {
          pendingCreate = null;
          throw err;
        }
      );
    }
    return pendingCreate;
  }

  async function syncMessage(id: string, input: SyncInput, at: number): Promise<void> {
    const message = input.messages[at]!;
    const key = message.key;
    if (!key) return;
    const want = wantedProposal(input, at);
    const saved = input.saved.has(at);
    const prev = sent.get(key);
    const mine = input.entries.filter((e) => e.at === at);
    const put = (proposal: Proposal, isSaved: boolean) =>
      remote.putMessage(id, key, {
        role: message.role,
        content: message.content,
        ...(proposal === "pending" ? { proposalState: "pending" as const } : {}),
        ...(() => {
          const toolState = toToolState(
            message,
            mine.map(({ action, context }) => ({ action, ...(context ? { context } : {}) })),
            isSaved
          );
          return Object.keys(toolState).length > 0 ? { toolState } : {};
        })(),
      });
    if (!prev) {
      // A message first stored already confirmed is stored pending, then moved on.
      await put(want === null ? null : "pending", saved);
      sent.set(key, { key, proposal: want === null ? null : "pending", saved });
    }
    const now = sent.get(key)!;
    if (saved && !now.saved) {
      await put(now.proposal, true);
      sent.set(key, { ...now, saved: true });
    }
    const after = sent.get(key)!;
    if (after.proposal === "pending" && want === "unconfirmed") {
      await remote.setProposal(id, key, "unconfirmed");
      sent.set(key, { ...after, proposal: "unconfirmed" });
    } else if (after.proposal === "pending" && want === null) {
      await remote.setProposal(id, key, saved ? "confirmed" : "cancelled");
      sent.set(key, { ...after, proposal: null });
    }
  }

  async function run(input: SyncInput, mine: number): Promise<boolean> {
    try {
      const id = await ensureRemoteId(mine);
      for (let at = 0; at < input.messages.length; at++) {
        if (mine !== epoch) return false;
        await syncMessage(id, input, at);
      }
      const last = [...input.messages].reverse().find((m) => m.key)?.key;
      if (last && last !== through) {
        through = last;
        options.onSynced?.(last);
      }
      return true;
    } catch {
      // Offline, signed out or refused: the tab copy keeps the text, the next push retries.
      return false;
    }
  }

  return {
    push(input) {
      const mine = epoch;
      const done = chain.then(() => (mine === epoch ? run(input, mine) : false));
      chain = done.then(() => undefined);
      return done;
    },
    syncedThrough: () => through,
    markSynced(key) {
      through = key;
    },
    remoteId: () => remoteId,
    async ensureId() {
      if (remoteId) return remoteId;
      const mine = epoch;
      try {
        const id = await ensureRemoteId(mine);
        return mine === epoch ? id : undefined;
      } catch {
        return undefined;
      }
    },
    use(next) {
      remote = next;
    },
    seed(states) {
      sent = new Map([...sent, ...states.map((s) => [s.key, s] as const)]);
    },
    reset(next) {
      epoch += 1;
      pendingCreate = null;
      remoteId = next;
      through = undefined;
      sent = new Map();
    },
  };
}
