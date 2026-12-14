import type { ChatMessage, FieldDescriptor, PendingAction } from "./types.js";

/** A write awaiting the user's answer, with what is needed to confirm it. */
export interface PendingEntry {
  action: PendingAction;
  /** Context of the request that proposed it: a confirm runs there, even after a venue switch. */
  context: Readonly<Record<string, unknown>> | undefined;
  /** Index of the reply that proposed it. */
  at: number;
  /** The write as last confirmed. Once set, it may have run: never call it unchanged. */
  attempted?: PendingAction;
  /** Set when a confirmed write was not reported as saved. */
  formError?: string;
  /** The server will not send this action again: Confirm stays off. */
  wontResend?: boolean;
}

/** A proposal that was confirmed and saved, shown as a read-only card. */
export interface SavedAction {
  action: PendingAction & { fields: FieldDescriptor[] };
  /** The number of messages the card follows. */
  after: number;
  /** ISO time until which the server says this save can be undone. Absent: not undoable. */
  undoableUntil?: string;
}

/**
 * Adds a proposal. Proposals with fields are independent cards. A tool without
 * fields has one confirm bar, so the newest replaces the last.
 */
export function addPending(entries: PendingEntry[], entry: PendingEntry): PendingEntry[] {
  const kept = entry.action.fields ? entries : entries.filter((e) => e.action.fields);
  return [...kept, entry];
}

/**
 * What to record when a pending write is dropped. A proposal is named by its
 * values, so the note is less easily read as being about a sibling.
 */
export function abandonNote(
  { action, attempted }: PendingEntry,
  notes: { actionCancelled: string; actionNotSaved: string }
): string {
  const note = attempted ? notes.actionNotSaved : notes.actionCancelled;
  const name = (attempted ?? action).fields
    ?.filter(
      ({ value }) => typeof value === "number" || (typeof value === "string" && value !== "")
    )
    // A select's value is an id: name it the way staff see it (#11179).
    .map(({ label, value, options }) => {
      const shown = options?.find((option) => option.value === value)?.label ?? value;
      return `${label}: ${String(shown)}`;
    })
    .join(", ");
  return name ? `${name}. ${note}` : note;
}

/** `messages` with `note` added to the reply at `index`, if there is a reply there. */
export function withNoteOnReply(
  messages: ChatMessage[],
  index: number,
  note: string
): ChatMessage[] {
  return messages.map((message, i) =>
    i === index && message.role === "assistant"
      ? message.note?.includes(note)
        ? message
        : { ...message, note: message.note ? `${message.note} ${note}` : note }
      : message
  );
}

/**
 * Which of the first `length` messages proposed a write that has no answer yet.
 * A reply with an attempted write is never also marked as merely pending.
 */
export function pendingMarks(
  entries: readonly PendingEntry[],
  length: number
): { pending: number[]; unconfirmed: number[] } {
  const stored = entries.filter((e) => e.at < length);
  const unconfirmed = [...new Set(stored.filter((e) => e.attempted).map((e) => e.at))];
  const pending = [...new Set(stored.map((e) => e.at))].filter((at) => !unconfirmed.includes(at));
  return { pending, unconfirmed };
}

export function removePending(entries: PendingEntry[], actionId: string): PendingEntry[] {
  return entries.filter((e) => e.action.actionId !== actionId);
}

export function replacePending(
  entries: PendingEntry[],
  actionId: string,
  next: PendingEntry
): PendingEntry[] {
  return entries.map((e) => (e.action.actionId === actionId ? next : e));
}

export function withFormError(
  entries: PendingEntry[],
  actionId: string,
  formError: string | undefined
): PendingEntry[] {
  return entries.map((e) => (e.action.actionId === actionId ? { ...e, formError } : e));
}

/** True when the same write is already waiting (the model proposed it again). */
export function isAlreadyPending(entries: PendingEntry[], action: PendingAction): boolean {
  const key = JSON.stringify([action.toolName, action.toolInput]);
  return entries.some((e) => JSON.stringify([e.action.toolName, e.action.toolInput]) === key);
}

/** The write as it was confirmed: edited values on the input and on the fields. */
export function withValues(
  action: PendingAction,
  values: Readonly<Record<string, unknown>>
): PendingAction {
  const toolInput = { ...action.toolInput, ...values };
  if (!action.fields) return { ...action, toolInput };
  const fields = action.fields.map(({ error: _error, ...descriptor }) => ({
    ...descriptor,
    value: toolInput[descriptor.field],
  }));
  return { ...action, toolInput, fields };
}
