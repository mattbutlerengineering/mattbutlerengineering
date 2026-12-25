/**
 * Describes one domain object to the assistant: name, purpose and fields.
 */
export interface DomainContextSchema {
  name: string;
  description: string;
  fields: string;
}

export interface DomainContext {
  schemas: DomainContextSchema[];
}

/**
 * One generated UI element inside a chat message: a type, props and children.
 */
export interface ChatMessageElement {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  children?: string[];
}

/** A clarifying question the agent asks with the `question` stream event. */
export interface ChatQuestion {
  id: string;
  prompt: string;
  options: { value: string; label: string }[];
  /** Several answers may be chosen. */
  multi?: boolean;
  /** Offer an Other text field. */
  allowOther?: boolean;
  /** `value` of the option the agent recommends. */
  recommended?: string;
  /** One line on why it is recommended. */
  recommendedReason?: string;
}

/** Where a navigation button goes. The host turns it into a path; rialto never navigates. */
export interface ChatNavigationTarget {
  page: string;
  focus?: { kind: string; id: string };
  focusDate?: string;
  /** A form to open prefilled (`offer_form`): the host applies `data` and the user saves there. */
  form?: { id: string; data: Record<string, string> };
}

/** A button the agent offers (the `navigation` event). Staff tap it; nothing moves on its own. */
export interface ChatNavigation {
  label: string;
  target: ChatNavigationTarget;
}

/** A memory note saved during this reply (the `memory_updated` event). */
export interface ChatMemoryUpdate {
  id: string;
  content: string;
}

/**
 * One turn of a `ChatPanel` conversation, from the user or the assistant.
 */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Idempotency key for the stored copy: sending the same key again stores one message. Never sent to the model. */
  key?: string;
  elements?: ChatMessageElement[];
  /** Read-only resource cards the server derived from read tool results. */
  cards?: ResourceCardData[];
  /** Next steps the agent offers after this reply (the `suggestions` event). */
  followUps?: string[];
  /** A clarifying question the agent asks after this reply (the `question` event). */
  question?: ChatQuestion;
  /** A button that opens a page, offered with this reply (the `navigation` event). */
  navigation?: ChatNavigation;
  /** Saved memory notes recorded during this reply (`memory_updated` events). Never sent back. */
  memoryUpdates?: ChatMemoryUpdate[];
  /** A local outcome shown under the message (e.g. a cancelled action). */
  note?: string;
  /** Records the reply cites. `[^1]` in `content` is the first entry, `[^2]` the second. Never sent back. */
  sources?: ChatSource[];
  /** Server's trace id for the turn that wrote this reply. Never sent back. */
  traceId?: string;
}

import type { SourceChipPreview, SourceChipRecordRef } from "../SourceChip/SourceChip.js";

/** Identifies a live workspace record associated with a citation, resource card, or proposal. */
export type ChatRecordRef = SourceChipRecordRef;

/** A venue record a reply cites, shown as a numbered `SourceChip`. */
export interface ChatSource {
  id: string;
  /** Names the record, e.g. "Reservation for Avery Chen". */
  label: string;
  /** Same-origin relative path or https URL; anything else renders a chip with no link. */
  href?: string;
  /** Optional record kind (e.g. "reservation", "table") for spatial workspace highlighting. */
  kind?: string;
  /** Optional structured metadata displayed inside `SourceChip`'s `HoverCard` preview. */
  preview?: SourceChipPreview;
}

/** A thumbs up or down on one reply, named by the server's trace id for that turn. */
export interface ChatFeedback {
  traceId: string;
  rating: "up" | "down";
  /** Optional words with a thumbs down. */
  comment?: string;
}

/**
 * Wire shape of one field of a proposal. Mirrors `FieldDescriptor` in @mbe/types;
 * rialto may not import @mbe/* (lib-external.test.ts), so the shape is restated here.
 */
export interface FieldDescriptor {
  field: string;
  kind:
    | "text"
    | "longText"
    | "number"
    | "money"
    | "boolean"
    | "date"
    | "time"
    | "partySize"
    | "table"
    | "days"
    | "tags"
    | "select";
  label: string;
  value?: unknown;
  /** The value before this change. When present and different, a proposal shows before and after. */
  previous?: unknown;
  options?: { value: string; label: string }[];
  error?: string;
  /** Inclusive lower bound for `number` and `partySize` fields. Forwarded to NumberInput. */
  min?: number;
  /** Inclusive upper bound for `number` and `partySize` fields. Forwarded to NumberInput. */
  max?: number;
  /** Stepper increment for `number` and `partySize` fields. Forwarded to NumberInput. */
  step?: number;
}

/**
 * A write the assistant proposed that waits for the user to confirm it.
 */
export interface PendingAction {
  actionId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  fields?: FieldDescriptor[];
}

/** A read tool's result as a read-only card. Mirrors `ResourceCardEvent` in @mbe/types, minus `type`. */
export interface ResourceCardData {
  cardId: string;
  toolName: string;
  title: string;
  fields: FieldDescriptor[];
}

/** One tool call of the reply in flight, as `tool_status` lines report it. */
export interface ActivityStep {
  id: string;
  tool: string;
  status: "running" | "done" | "failed";
}

/** A multi-step plan the agent proposed, and where staff left it. */
export interface PlanState {
  planId: string;
  steps: ReadonlyArray<{ id: string; label: string }>;
  /** `proposed` waits for Proceed or Cancel; `running` follows the reply; `done` has finished. */
  status: "proposed" | "running" | "done";
}

/** Where a stored proposal stands. `unconfirmed` is final: the write may have run, never send it again. */
export type RemoteProposalState = "pending" | "confirmed" | "cancelled" | "unconfirmed";

/** One message of a stored conversation, as the host's server holds it. */
export interface RemoteChatMessage {
  /** Order in the conversation, starting at 0. */
  position: number;
  /** The message's idempotency key. */
  key: string;
  role: string;
  content: string;
  /** Whatever `putMessage` stored: opaque to the host. */
  toolState?: unknown;
  proposalState?: RemoteProposalState | null;
}

export interface RemoteChatPage {
  conversationId: string;
  /** Oldest first. */
  messages: RemoteChatMessage[];
}

/**
 * The stored copy of a conversation, supplied by the host app: rialto owns no transport.
 * Every method may reject (offline, signed out); the chat then keeps working from the
 * tab copy and tries again on its next save. Never log message text from an adapter.
 */
export interface ChatRemote {
  /** The latest page of conversation `conversationId`, or of the newest one. Null when there is none. */
  load: (conversationId?: string) => Promise<RemoteChatPage | null>;
  /** The page of messages before `beforePosition`. */
  loadEarlier: (conversationId: string, beforePosition: number) => Promise<RemoteChatPage | null>;
  create: () => Promise<string>;
  /** Idempotent by `key`. */
  putMessage: (
    conversationId: string,
    key: string,
    message: {
      role: "user" | "assistant";
      content: string;
      toolState?: unknown;
      proposalState?: "pending";
    }
  ) => Promise<void>;
  setProposal: (
    conversationId: string,
    key: string,
    state: Exclude<RemoteProposalState, "pending">
  ) => Promise<void>;
}

/** What the stored copy holds for one message. */
export interface SentState {
  key: string;
  proposal: "pending" | "unconfirmed" | null;
  saved: boolean;
}

/** What a teammate/manager receives when staff hand a conversation off. Never holds transcript text. */
export interface HandoffRequest {
  reason: string;
  /** AI summary, written by the host. */
  summary: string;
  suggestedNextStep: string;
  /** Chosen recipient id when a recipient list was offered (#12606). */
  recipientId?: string;
  /** Chosen recipient display label (#12606). */
  recipientLabel?: string;
  /** Optional shift note entered by staff before confirming (#12606). */
  note?: string;
  /** Pending actions attached to the handoff (#12606). */
  pendingActions?: readonly string[];
}

/** A selectable teammate or shift queue for handoff (#12606). */
export interface HandoffRecipient {
  id: string;
  label: string;
}

/** The handoff the host offers: what the manager gets, plus how to name and reach them. */
export interface HandoffDraft extends HandoffRequest {
  /** Who is waited on, e.g. "Sam". Defaults to "a manager". */
  manager?: string;
  /** Same-origin relative path or https URL to the transcript; anything else shows no link. */
  transcriptHref?: string;
  /** Optional teammate / shift queue choices (#12606). */
  recipients?: readonly HandoffRecipient[];
  /** Preselected recipient id when `recipients` is provided (#12606). */
  defaultRecipientId?: string;
  /** Shows an editable shift note field before confirming (#12606). */
  editableNote?: boolean;
}
