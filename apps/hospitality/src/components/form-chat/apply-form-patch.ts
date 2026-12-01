import { defaultT } from "../../i18n/default-t.js";
import { FORM_PATCH_FIELDS, type FormChatAdapter, type FormPatch } from "./form-chat-adapter.js";
import { isRecord, type FormPatchOutcome } from "./form-chat-stream.js";

/** Key of the one error a failed check reports, since it belongs to no single field. */
export const CHECK_FAILED_KEY = "check";

/** Shape-checks an untrusted patch: this adapter's form, only its fields, only string values. */
function toFormPatch(adapter: FormChatAdapter, patch: unknown): FormPatch | null {
  if (!isRecord(patch) || patch.form !== adapter.form || !isRecord(patch.data)) return null;
  const allowed = FORM_PATCH_FIELDS[adapter.form];
  const entries = Object.entries(patch.data);
  const wellFormed = entries.every(
    ([field, value]) => allowed.includes(field) && typeof value === "string"
  );
  if (!wellFormed) return null;
  return { form: adapter.form, data: Object.fromEntries(entries) as Record<string, string> };
}

/**
 * The patch gate: an untrusted patch from the stream becomes `applied`, `rejected` or
 * `malformed`. It never commits; the caller writes an `applied` patch through the adapter.
 */
export async function applyFormPatch(
  adapter: FormChatAdapter,
  draft: Record<string, string>,
  patch: unknown
): Promise<FormPatchOutcome> {
  const shaped = toFormPatch(adapter, patch);
  if (shaped === null) return { kind: "malformed" };
  try {
    return await adapter.validate(shaped, { draft });
  } catch {
    // A check that could not run must not let the patch through.
    return { kind: "rejected", errors: { [CHECK_FAILED_KEY]: defaultT("formChat.couldNotCheck") } };
  }
}
