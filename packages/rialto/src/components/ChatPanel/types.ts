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
}

/**
 * One turn of a `ChatPanel` conversation, from the user or the assistant.
 */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  elements?: ChatMessageElement[];
  /** Read-only resource cards the server derived from read tool results. */
  cards?: ResourceCardData[];
  /** Next steps the agent offers after this reply (the `suggestions` event). */
  followUps?: string[];
  /** A clarifying question the agent asks after this reply (the `question` event). */
  question?: ChatQuestion;
  /** A local outcome shown under the message (e.g. a cancelled action). */
  note?: string;
  /** Server's trace id for the turn that wrote this reply. Never sent back. */
  traceId?: string;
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
  options?: { value: string; label: string }[];
  error?: string;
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
