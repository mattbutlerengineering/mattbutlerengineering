import type { TFunction } from "i18next";
import { GUEST_MESSAGE_MAX_LENGTH } from "@mbe/types";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import { emptyRow, validateRows, type AddDatesForm, type DateRow } from "./add-dates-draft.js";

/**
 * The Add special date sheet's side of the form chat. Policy only: the sheet hands in its form and
 * its own edit handler, and nothing here saves anything. The chat sets the dates (each a Closed
 * row) and the guest message; `validateRows` is the gate, so the chat refuses exactly what Next
 * would flag. Special hours stays the day editor's.
 */

export interface SpecialDatesBindings {
  readonly form: AddDatesForm;
  /** Today on the venue clock: a date before it cannot be closed. */
  readonly today: string;
  readonly t: TFunction;
  /** The sheet's own edit handler, which also tells its save attempts the form changed. */
  readonly onChange: (next: AddDatesForm) => void;
  readonly newKey: () => string;
}

const MAX_DATES = 31;

const datesOf = (form: AddDatesForm): string[] =>
  form.rows.map((row) => row.date).filter((date) => date !== "");

const messageOfForm = (form: AddDatesForm): string =>
  form.shareMessage ? form.sharedMessage : (form.rows[0]?.message ?? "");

function parseDates(value: string): string[] {
  return value === "" ? [] : value.split(",");
}

/** The form after a patch: one row per date (a row whose date stays is kept), then the message. */
function withPatch(
  form: AddDatesForm,
  data: Record<string, string>,
  newKey: () => string
): AddDatesForm {
  const dated =
    data.dates === undefined
      ? form
      : {
          ...form,
          rows: parseDates(data.dates).map(
            (date): DateRow => form.rows.find((r) => r.date === date) ?? emptyRow(newKey(), date)
          ),
        };
  if (data.message === undefined) return dated;
  const message = data.message;
  // "Every date" means nothing with one date: its message is the row's own, and shareMessage
  // must turn off too, or a stale sharedMessage keeps showing (and saving) over it (#10862).
  return dated.rows.length > 1
    ? { ...dated, shareMessage: true, sharedMessage: message }
    : { ...dated, shareMessage: false, rows: dated.rows.map((row) => ({ ...row, message })) };
}

/** A shared message over several dates whose own messages differ would hide them behind one. */
function overwritesRowMessages(form: AddDatesForm, next: AddDatesForm, message: string): boolean {
  return (
    !form.shareMessage &&
    next.rows.length > 1 &&
    next.rows.some((row) => row.message !== "" && row.message !== message)
  );
}

function errorsFor(
  next: AddDatesForm,
  data: Record<string, string>,
  b: SpecialDatesBindings
): Record<string, string> {
  const t = b.t;
  const dates = data.dates === undefined ? undefined : parseDates(data.dates);
  if (dates?.length === 0) return { dates: t("formChat.specialDates.noDates") };
  // A Special hours row is the day editor's: replacing the dates must not silently drop it.
  const dropped = dates && b.form.rows.find((r) => r.kind === "hours" && !dates.includes(r.date));
  if (dropped) return { dates: t("formChat.specialDates.hoursRowKept", { date: dropped.date }) };
  if (data.message !== undefined && data.message.trim().length > GUEST_MESSAGE_MAX_LENGTH) {
    return {
      message: t("formChat.specialDates.messageTooLong", { max: GUEST_MESSAGE_MAX_LENGTH }),
    };
  }
  if (data.message !== undefined && overwritesRowMessages(b.form, next, data.message)) {
    return { message: t("formChat.specialDates.messagesDiffer") };
  }
  const problem = validateRows(next, b.today);
  if (problem === null) return {};
  const row = next.rows.find((r) => r.key === problem.key);
  if (problem.field === "message") {
    return {
      message: t("formChat.specialDates.messageTooLong", { max: GUEST_MESSAGE_MAX_LENGTH }),
    };
  }
  if (problem.field === "hours") return { dates: t("formChat.specialDates.hoursNeedsOne") };
  return { dates: t("formChat.specialDates.dateUnusable", { date: row?.date ?? "" }) };
}

export function createSpecialDatesChatAdapter(b: SpecialDatesBindings): FormChatAdapter {
  return {
    form: "specialDates",
    draftOf: () => ({ dates: datesOf(b.form).join(","), message: messageOfForm(b.form) }),
    async validate(patch: FormPatch): Promise<FormPatchOutcome> {
      const { data } = patch;
      // Dates beyond what a sheet reasonably holds are a mistake, not a request.
      if (data.dates !== undefined && parseDates(data.dates).length > MAX_DATES) {
        return {
          kind: "rejected",
          errors: { dates: b.t("formChat.specialDates.tooMany", { max: MAX_DATES }) },
        };
      }
      const errors = errorsFor(withPatch(b.form, data, b.newKey), data, b);
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data };
    },
    commit(data) {
      b.onChange(withPatch(b.form, data, b.newKey));
    },
  };
}
