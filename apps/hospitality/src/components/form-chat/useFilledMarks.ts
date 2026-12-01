import { useCallback, useState } from "react";
import { focusFirstFilledField } from "./focus-first-filled-field.js";
import { changedFields } from "./form-chat-stream.js";

/**
 * Which fields of a form the chat filled and the staff member has not touched since.
 *
 * It reads the form only through its flat `draft` snapshot (the adapter's `draftOf()`, passed on
 * every render), so it is independent of how the form holds its state. A commit marks every
 * field whose value differs between the draft before it and the draft on the render after it,
 * so a table the form re-picked after a party change is marked too. A field stays marked while
 * its value is the one the chat set: typing a different value removes the mark for good, a
 * draft reset to its original values clears them all. There is no timer; review happens
 * mid-service.
 */

type Draft = Record<string, string>;

interface MarksState {
  /** The draft just before a commit, until the render after it has been compared. */
  pending: Draft | null;
  /** Field to the value the chat set. */
  chatSet: Draft;
}

const NONE: MarksState = { pending: null, chatSet: {} };

export function useFilledMarks(
  draft: Draft,
  groupOf: (field: string) => string = (field) => field
) {
  const [state, setState] = useState<MarksState>(NONE);

  // Both adjustments below happen while rendering: they derive state from the draft rather than
  // run an effect that sets state after paint.
  let next = state;
  if (next.pending !== null) {
    // A field a commit left empty (a table the form no longer offers) was not filled.
    const changed = changedFields(next.pending, draft).filter((field) => draft[field] !== "");
    const set = Object.fromEntries(changed.map((field) => [field, draft[field] ?? ""]));
    next = { pending: null, chatSet: { ...next.chatSet, ...set } };
  }
  const stillSet = Object.entries(next.chatSet).filter(([field, value]) => draft[field] === value);
  if (stillSet.length !== Object.keys(next.chatSet).length) {
    next = { ...next, chatSet: Object.fromEntries(stillSet) };
  }
  if (next !== state) setState(next);

  /** Call right after a commit, with the draft as it was just before it. */
  const noteCommit = useCallback((before: Draft) => {
    // A second commit before the first render keeps the earliest snapshot.
    setState((s) => ({ ...s, pending: s.pending ?? before }));
  }, []);

  const filledFields = Object.keys(next.chatSet);
  return {
    filledFields,
    // Fields of one group (a guest and the contact fields picking them prefills) count once.
    count: new Set(filledFields.map(groupOf)).size,
    isFilled: (field: string) => field in next.chatSet,
    noteCommit,
    /** Review: focus the first marked field. */
    review: focusFirstFilledField,
  };
}
