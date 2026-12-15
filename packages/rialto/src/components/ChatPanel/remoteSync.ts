import type { ChatMessage, ChatRemote } from "./types.js";
import type { PendingEntry } from "./pendingActions.js";
import { toToolState } from "./remoteConversation.js";

type Proposal = "pending" | "unconfirmed" | null;

/** What the stored copy holds for one message. */
export interface SentState {
  key: string;
  proposal: Proposal;
  saved: boolean;
}

export interface SyncInput {
  /** The settled messages of the tab copy, oldest first. */
  messages: readonly ChatMessage[];
  marks: { pending: readonly number[]; unconfirmed: readonly number[] };
  entries: readonly PendingEntry[];
  /** Indexes of the replies whose confirmed write was reported saved. */
  saved: ReadonlySet<number>;
}

export interface RemoteSync {
  /** Queues what the stored copy lacks; resolves when done. Never rejects: a failure is retried by the next push. */
  push: (input: SyncInput) => Promise<void>;
  /** Records what the stored copy already holds (after loading it). */
  seed: (states: readonly SentState[]) => void;
  /** The stored conversation this follows, once there is one. */
  remoteId: () => string | undefined;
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
  onRemoteId: (id: string) => void
): RemoteSync {
  let remote = initialRemote;
  let remoteId = initialRemoteId;
  let sent = new Map<string, SentState>();
  let chain: Promise<void> = Promise.resolve();
  // Bumped by reset: work queued for the old conversation must not write into the new one.
  let epoch = 0;

  async function ensureRemoteId(): Promise<string> {
    if (remoteId) return remoteId;
    const created = await remote.create();
    remoteId = created;
    onRemoteId(created);
    return created;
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

  async function run(input: SyncInput, mine: number): Promise<void> {
    try {
      const id = await ensureRemoteId();
      for (let at = 0; at < input.messages.length; at++) {
        if (mine !== epoch) return;
        await syncMessage(id, input, at);
      }
    } catch {
      // Offline, signed out or refused: the tab copy keeps the text, the next push retries.
      return;
    }
  }

  return {
    push(input) {
      const mine = epoch;
      chain = chain.then(() => (mine === epoch ? run(input, mine) : undefined));
      return chain;
    },
    remoteId: () => remoteId,
    use(next) {
      remote = next;
    },
    seed(states) {
      sent = new Map([...sent, ...states.map((s) => [s.key, s] as const)]);
    },
    reset(next) {
      epoch += 1;
      remoteId = next;
      sent = new Map();
    },
  };
}
