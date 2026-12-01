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

function scalarErrors(
  data: Record<string, string>,
  merged: Record<string, string>,
  b: GuestDrawerBindings
): Errors {
  const parsed = createGuestFormSchema(b.t).safeParse({
    name: merged.name ?? "",
    email: merged.email ?? "",
    phone: merged.phone ?? "",
    notes: merged.notes ?? "",
  });
  const errors: Errors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0]);
      if (data[field] !== undefined && errors[field] === undefined) errors[field] = issue.message;
    }
  }
  if (data.notes !== undefined && data.notes.length > MAX_NOTES_CHARS) {
    errors.notes = b.t("formChat.guest.notesTooLong", { max: MAX_NOTES_CHARS });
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
        ...scalarErrors(data, merged, b),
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
        if (value !== undefined) b.setField(field, value);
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
