import type { TFunction } from "i18next";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import { createGuestFormSchema, DIETARY_RESTRICTION_OPTIONS } from "./guest-form-schema.js";

/**
 * The guest drawer's side of the form chat. Policy only: the drawer hands in its current values
 * and its own setters, and nothing here saves anything.
 *
 * Name, email, phone and notes are checked with the drawer's own schema, for the patched fields
 * only (a half-typed email elsewhere does not block a phone number). Tags and dietary values are
 * comma lists that are added to what the form holds, never replacing it: a chat turn must not
 * silently drop a guest's allergy. Dietary values must be one of the drawer's eight options.
 */

type ScalarField = "name" | "email" | "phone" | "notes";
const SCALAR_FIELDS: readonly ScalarField[] = ["name", "email", "phone", "notes"];
const MAX_TAG_CHARS = 40;
const MAX_NOTES_CHARS = 500;

export interface GuestDrawerBindings {
  /** The drawer's values right now, as flat strings; tags and dietary values are comma lists. */
  draft: Record<string, string>;
  t: TFunction;
  setField: (name: ScalarField, value: string) => void;
  /** Sets the lists the reducer holds beyond the form fields. */
  setExtras: (extras: { tags?: string[]; dietaryRestrictions?: string[] }) => void;
}

type Errors = Record<string, string>;

function listOf(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** `held` first, then the new values, each once. */
function withAdded(held: string[], added: string[]): string[] {
  return [...held, ...added.filter((item) => !held.includes(item))];
}

/** Case and spacing do not make a note different: "Peanut  allergy" repeats "peanut allergy". */
const normalised = (note: string) => note.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Notes the chat adds go after the ones the guest has. The held note is kept word for word and
 * never replaced, even by longer text that contains it: "No nut allergy reported" contains
 * "Nut allergy" and says the opposite.
 */
function notesAfter(held: string | undefined, added: string): string {
  const current = (held ?? "").trim();
  const next = added.trim();
  if (current === "") return next;
  // Already present means the same whole note or the same whole line, never a substring: "allergic
  // to nuts" sits inside "Not allergic to nuts" and means the opposite.
  const target = normalised(next);
  const heldNotes = [normalised(current), ...current.split("\n").map(normalised)];
  if (next === "" || heldNotes.includes(target)) return current;
  return `${current}\n${next}`;
}

/** Over the limit only when the patch grows the note; one already contained in a long note is no-op. */
function notesOverLimit(held: string | undefined, added: string): boolean {
  const result = notesAfter(held, added);
  return result.length > MAX_NOTES_CHARS && result !== (held ?? "").trim();
}

/** A patch never clears an email, phone or notes the guest already has; staff do that by hand. */
const KEEP_IF_HELD: readonly ScalarField[] = ["email", "phone", "notes"];

function scalarErrors(
  data: Record<string, string>,
  merged: Record<string, string>,
  draft: Record<string, string>,
  b: GuestDrawerBindings
): Errors {
  const notes = data.notes === undefined ? merged.notes : notesAfter(draft.notes, data.notes);
  const parsed = createGuestFormSchema(b.t).safeParse({
    name: merged.name ?? "",
    email: merged.email ?? "",
    phone: merged.phone ?? "",
    notes: notes ?? "",
  });
  const errors: Errors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0]);
      if (data[field] !== undefined && errors[field] === undefined) errors[field] = issue.message;
    }
  }
  if (data.notes !== undefined && notesOverLimit(draft.notes, data.notes)) {
    errors.notes = b.t("formChat.guest.notesTooLong", { max: MAX_NOTES_CHARS });
  }
  for (const field of KEEP_IF_HELD) {
    if (data[field] !== undefined && data[field].trim() === "" && (draft[field] ?? "") !== "") {
      errors[field] = b.t("formChat.guest.wouldClear", { field: b.t(`crm.drawer.${field}`) });
    }
  }
  return errors;
}

function dietaryErrors(data: Record<string, string>, b: GuestDrawerBindings): Errors {
  if (data.dietaryRestrictions === undefined) return {};
  const values = listOf(data.dietaryRestrictions).map((value) => value.toLowerCase());
  const options: readonly string[] = DIETARY_RESTRICTION_OPTIONS;
  const unknown = values.find((value) => !options.includes(value));
  if (values.length === 0 || unknown !== undefined) {
    return {
      dietaryRestrictions: b.t("formChat.guest.dietaryNotAnOption", {
        value: unknown ?? data.dietaryRestrictions,
      }),
    };
  }
  return {};
}

function tagErrors(data: Record<string, string>, b: GuestDrawerBindings): Errors {
  if (data.tags === undefined) return {};
  const tags = listOf(data.tags);
  return tags.length === 0 || tags.some((tag) => tag.length > MAX_TAG_CHARS)
    ? { tags: b.t("formChat.guest.tagInvalid", { max: MAX_TAG_CHARS }) }
    : {};
}

export function createGuestDrawerChatAdapter(b: GuestDrawerBindings): FormChatAdapter {
  return {
    form: "guest",
    draftOf: () => b.draft,
    async validate(patch: FormPatch, { draft }): Promise<FormPatchOutcome> {
      const { data } = patch;
      const merged = { ...draft, ...data };
      const errors: Errors = {
        ...scalarErrors(data, merged, draft, b),
        ...dietaryErrors(data, b),
        ...tagErrors(data, b),
      };
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data };
    },
    commit(data) {
      for (const field of SCALAR_FIELDS) {
        const value = data[field];
        if (value === undefined) continue;
        // A hand edit between validate and commit must not push a note over its limit.
        if (field === "notes" && notesOverLimit(b.draft.notes, value)) continue;
        b.setField(field, field === "notes" ? notesAfter(b.draft.notes, value) : value);
      }
      const extras = {
        ...(data.dietaryRestrictions !== undefined
          ? {
              dietaryRestrictions: withAdded(
                listOf(b.draft.dietaryRestrictions),
                listOf(data.dietaryRestrictions).map((value) => value.toLowerCase())
              ),
            }
          : {}),
        ...(data.tags !== undefined
          ? { tags: withAdded(listOf(b.draft.tags), listOf(data.tags)) }
          : {}),
      };
      if (Object.keys(extras).length > 0) b.setExtras(extras);
    },
  };
}
