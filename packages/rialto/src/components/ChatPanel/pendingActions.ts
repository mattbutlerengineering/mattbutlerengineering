import type { FieldDescriptor, PendingAction } from "./useChatStream.js";

/** A write awaiting the user's answer, with what is needed to confirm it. */
export interface PendingEntry {
  action: PendingAction;
  /** Context of the request that proposed it: a confirm runs there, even after a venue switch. */
  context: Readonly<Record<string, unknown>> | undefined;
  /** Set when a confirmed write was not reported as saved. */
  formError?: string;
}

/** A proposal that was confirmed and saved, shown as a read-only card. */
export interface SavedAction {
  action: PendingAction & { fields: FieldDescriptor[] };
  /** The number of messages the card follows. */
  after: number;
}

/**
 * Adds a proposal. Proposals with fields are independent cards. A tool without
 * fields has one confirm bar, so the newest replaces the last.
 */
export function addPending(entries: PendingEntry[], entry: PendingEntry): PendingEntry[] {
  const kept = entry.action.fields ? entries : entries.filter((e) => e.action.fields);
  return [...kept, entry];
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
