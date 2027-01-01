import { useState } from "react";

/** A field that was never touched can go from unset to empty. That is not a change. */
const snapshot = (values: unknown) =>
  JSON.stringify(values, (_key, value: unknown) =>
    value === "" || value === null ? undefined : value
  );

/**
 * Whether what the user typed or picked differs from what the form opened with, for a dialog's
 * `hasUnsavedChanges` (ADR-100). Pass only what the user sets: a value the page picks by itself would
 * read as a change. `form` names the form that is open; when it changes, its values are the new start.
 */
export function useUnsavedChanges(values: unknown, form?: unknown): boolean {
  const now = snapshot(values);
  const [start, setStart] = useState({ form, values: now });
  if (Object.is(start.form, form)) return now !== start.values;
  setStart({ form, values: now });
  return false;
}
