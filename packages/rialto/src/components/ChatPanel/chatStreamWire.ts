import type {
  ChatRemote,
  ChatMessage,
  ChatMemoryUpdate,
  ChatNavigation,
  ChatQuestion,
  ChatMessageElement,
  DomainContext,
  ChatSource,
  FieldDescriptor,
  PendingAction,
} from "./types.js";
import type { PendingEntry, SavedAction } from "./pendingActions.js";
import type { ActivityStep, PlanState } from "./types.js";

/**
 * The text the server sees for a message. A note rides along with its message
 * so the model learns the outcome (e.g. that the user cancelled), without
 * inventing a turn the server's strict user/assistant alternation would reject.
 */
export function toWireMessage(m: ChatMessage): { role: ChatMessage["role"]; content: string } {
  return { role: m.role, content: m.note ? `${m.content}\n\n${m.note}` : m.content };
}

/** Describes a tool call refused by server-side authorization during a chat stream. */
export interface PermissionDenial {
  toolName: string;
  reason: string;
}

export interface NDJSONLine {
  fields?: FieldDescriptor[];
  /** Records a reply cites: on a `sources` event, or riding along on a `text` line. */
  sources?: unknown[];
  type:
    | "text"
    | "tool_status"
    | "element"
    | "action_request"
    | "resource_card"
    | "permission_denied"
    | "trace"
    | "sources"
    | "suggestions"
    | "question"
    | "navigation"
    | "plan"
    | "memory_updated";
  traceId?: string;
  /** With `plan`: the plan staff answer by id. */
  planId?: string;
  /** With `plan`: what the agent will do, in order. */
  steps?: Array<{ id: string; label: string }>;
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
  /** With `failed`: the action is on record, so this card can never send it again. */
  wontResend?: boolean;
  /** The call was held for confirmation: nothing ran. */
  pending?: boolean;
  /** On a save report: ISO time until which the server can undo the write. Absent: it cannot. */
  undoableUntil?: string;
  /** `suggestions` event: the next steps offered. Wire data is untyped; see `toFollowUps`. */
  items?: unknown;
  /** `question` event: see `toQuestion`. */
  id?: string;
  prompt?: string;
  options?: unknown;
  multi?: boolean;
  allowOther?: boolean;
  /** `question` event: position of the recommended option, and why. */
  recommended?: number;
  why?: string;
  /** `navigation` event: see `toNavigation`. */
  page?: string;
  focus?: unknown;
  focusDate?: string;
  label?: string;
  /** `navigation` event from `offer_form`: the form to open and the patch to apply. */
  form?: unknown;
}

/** A form offer whose id and every field value are strings, else undefined. */
function toFormOffer(value: unknown): { id: string; data: Record<string, string> } | undefined {
  const form = value as { id?: unknown; data?: unknown } | null | undefined;
  if (typeof form !== "object" || form === null || typeof form.id !== "string") return undefined;
  const data = form.data;
  if (typeof data !== "object" || data === null) return undefined;
  const entries = Object.entries(data);
  if (!entries.every(([, v]) => typeof v === "string")) return undefined;
  return { id: form.id, data: Object.fromEntries(entries) as Record<string, string> };
}

/** A `navigation` event with a page and a label, else null. Malformed focus parts are dropped. */
export function toNavigation(line: NDJSONLine): ChatNavigation | null {
  if (line.type !== "navigation" || !line.page || !line.label) return null;
  const focus = line.focus as Record<string, unknown> | null | undefined;
  const hasFocus =
    typeof focus === "object" &&
    focus !== null &&
    typeof focus.kind === "string" &&
    typeof focus.id === "string";
  const form = toFormOffer(line.form);
  return {
    label: line.label,
    target: {
      page: line.page,
      ...(form ? { form } : {}),
      ...(hasFocus ? { focus: { kind: focus.kind as string, id: focus.id as string } } : {}),
      ...(typeof line.focusDate === "string" ? { focusDate: line.focusDate } : {}),
    },
  };
}

/** A `memory_updated` event carrying a saved note's id and text, else null. */
export function toMemoryUpdate(line: NDJSONLine): ChatMemoryUpdate | null {
  if (line.type !== "memory_updated" || !line.id || !line.content) return null;
  return { id: line.id, content: line.content };
}

/** The text of a `suggestions` event: the non-empty strings, or none if malformed. */
export function toFollowUps(line: NDJSONLine): string[] {
  if (line.type !== "suggestions" || !Array.isArray(line.items)) return [];
  return line.items.filter((i): i is string => typeof i === "string" && i.trim() !== "");
}

/** A `question` event with a prompt and at least one well-formed option, else null. */
export function toQuestion(line: NDJSONLine): ChatQuestion | null {
  if (line.type !== "question" || !line.id || !line.prompt || !Array.isArray(line.options)) {
    return null;
  }
  // The agent's tool names an option `id`; ChoiceCard calls it `value`.
  const options = line.options.flatMap((o) => {
    if (typeof o !== "object" || o === null) return [];
    const { value, id, label } = o as Record<string, unknown>;
    const key = typeof value === "string" ? value : id;
    return typeof key === "string" && typeof label === "string" ? [{ value: key, label }] : [];
  });
  if (options.length === 0) return null;
  const recommended =
    typeof line.recommended === "number" ? options[line.recommended]?.value : undefined;
  return {
    id: line.id,
    prompt: line.prompt,
    options,
    ...(line.multi ? { multi: true } : {}),
    ...(line.allowOther ? { allowOther: true } : {}),
    ...(recommended !== undefined ? { recommended } : {}),
    ...(recommended !== undefined && typeof line.why === "string"
      ? { recommendedReason: line.why }
      : {}),
  };
}

/** Wire data is untyped: a card field must carry the keys ResourceCard reads. */
export function isFieldDescriptor(f: unknown): f is FieldDescriptor {
  if (typeof f !== "object" || f === null) return false;
  const { field, kind, label } = f as Record<string, unknown>;
  return typeof field === "string" && typeof kind === "string" && typeof label === "string";
}

/** Validates structured preview metadata on a wire `ChatSource`, dropping malformed shapes safely. */
function parseSourcePreview(value: unknown): ChatSource["preview"] {
  if (typeof value !== "object" || value === null) return undefined;
  const { title, subtitle, badge, details } = value as Record<string, unknown>;
  if (typeof title !== "string" || title.length === 0) return undefined;
  const validDetails = Array.isArray(details)
    ? details.flatMap((row) => {
        if (typeof row !== "object" || row === null) return [];
        const { label, value: detailValue } = row as Record<string, unknown>;
        return typeof label === "string" && typeof detailValue === "string"
          ? [{ label, value: detailValue }]
          : [];
      })
    : undefined;
  return {
    title,
    ...(typeof subtitle === "string" ? { subtitle } : {}),
    ...(typeof badge === "string" ? { badge } : {}),
    ...(validDetails && validDetails.length > 0 ? { details: validDetails } : {}),
  };
}

/** Wire data is untyped: a source needs an id and a label; optional kind/preview are sanitized. */
function toChatSource(s: unknown): ChatSource | null {
  if (typeof s !== "object" || s === null) return null;
  const { id, label, href, kind, preview } = s as Record<string, unknown>;
  if (typeof id !== "string" || typeof label !== "string") return null;
  if (href !== undefined && typeof href !== "string") return null;
  const parsedPreview = parseSourcePreview(preview);
  return {
    id,
    label,
    ...(href !== undefined ? { href } : {}),
    ...(typeof kind === "string" ? { kind } : {}),
    ...(parsedPreview ? { preview: parsedPreview } : {}),
  };
}

/** Adds the valid, not-yet-seen (by id) sources after those already kept. */
export function mergeSources(kept: readonly ChatSource[], incoming: unknown[]): ChatSource[] {
  return incoming
    .flatMap((item) => {
      const source = toChatSource(item);
      return source ? [source] : [];
    })
    .reduce<ChatSource[]>(
      (all, source) => (all.some((s) => s.id === source.id) ? all : [...all, source]),
      [...kept]
    );
}

/** Lets a confirm watch its own reply for the outcome of the write. */
export interface StreamWatcher {
  /** Return true to consume the line. */
  onLine: (line: NDJSONLine) => boolean;
  /** Called once the reply ends, however it ended. */
  onEnd: () => void;
  /** The confirm shows its own failure, so the reply sets no chat error. */
  reportsOnCard?: boolean;
}

/** True for the line that says `toolName` wrote. */
export function isSaveReport(line: NDJSONLine, toolName: string): boolean {
  return (
    line.type === "tool_status" &&
    line.tool === toolName &&
    line.status === "complete" &&
    !line.failed
  );
}

export function toPendingAction(line: NDJSONLine): PendingAction | null {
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
   * or ended on a proposed write), and with one not sent because another chat's
   * confirmed write was in flight, so the host can put it back in the input.
   */
  onQueueReturned?: (content: string) => void;
  /**
   * Keeps the conversation for the life of the tab under this key, and shares it
   * with any other mounted chat that uses the same key. Remount the chat (a React
   * `key`) when this changes. Omit to keep nothing.
   */
  storageKey?: string;
  /**
   * The stored copy of the conversation (needs `storageKey`). The tab copy stays the fast
   * path; this one is read on a tab with no conversation, written through after each turn,
   * and is what another device or a reload after sign-in shows. Remount when `storageKey`
   * changes; a new adapter object (refreshed token) is picked up without remounting.
   */
  remote?: ChatRemote;
}

/**
 * State and actions returned by the `useChatStream` hook.
 */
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
  /** The tool calls of the latest reply, oldest first. They stay once it ends. */
  activity: ActivityStep[];
  /** The plan the agent proposed and has not been dropped, if any. */
  plan: PlanState | null;
  /** Answers the plan: Proceed runs it (optionally with only `selectedStepIds`), Cancel drops it. */
  answerPlan: (
    planId: string,
    answer: "proceed" | "cancel",
    selectedStepIds?: readonly string[]
  ) => Promise<void>;
  /** Tool calls the server refused during the current request. */
  permissionDenials: PermissionDenial[];
  send: (content: string) => Promise<void>;
  /** Cleanly aborts an in-flight stream (never a confirmed write) and immediately sends steering context. */
  steer: (content: string) => Promise<void>;
  stop: () => void;
  retry: () => Promise<void>;
  /** True while a confirmed write on this conversation awaits its report; New chat waits. */
  isConfirming: boolean;
  /**
   * True while that write was confirmed in another chat. `send` hands its text to
   * `onQueueReturned`, and `confirmAction` and `retry` do nothing, until it reports.
   */
  isConfirmingElsewhere: boolean;
  /** Ends the conversation and starts an empty one (not while a confirmed write is in flight). */
  reset: () => void;
  /**
   * Confirms `actionId` (default: `pendingAction`) with any edited `values`. Does
   * nothing while a reply is streaming: the proposal stays to be confirmed after.
   */
  confirmAction: (actionId?: string, values?: Record<string, unknown>) => Promise<void>;
  cancelAction: (actionId?: string) => void;
  /** True while the stored copy holds messages before the first one shown. */
  hasEarlier: boolean;
  isLoadingEarlier: boolean;
  /** Loads the page of stored messages before the first one shown. */
  loadEarlier: () => Promise<void>;
}
