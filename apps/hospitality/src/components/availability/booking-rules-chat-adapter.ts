import type { TFunction } from "i18next";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import {
  invalidBookingRules,
  type BookingRulesField,
  type BookingRulesForm,
} from "./booking-rules.js";

/**
 * The Booking rules page's side of the form chat. Policy only: the page hands in its current
 * values and its own setter, and nothing here saves anything. The page's `invalidBookingRules`
 * is the gate, so the chat refuses exactly what the page would flag.
 */

const FIELDS: readonly BookingRulesField[] = [
  "daysAhead",
  "noticeHours",
  "largestParty",
  "bookingLength",
  "pacingCovers",
  "pacingMinutes",
];

export interface BookingRulesBindings {
  /** The form right now, hand edits included. */
  form: BookingRulesForm;
  t: TFunction;
  /** The page's state setter: `commit` passes an updater so it lands on the newest form. */
  setForm: (update: (current: BookingRulesForm) => BookingRulesForm) => void;
}

export function createBookingRulesChatAdapter(b: BookingRulesBindings): FormChatAdapter {
  return {
    form: "bookingRules",
    draftOf: () => ({ ...b.form }),
    async validate(patch: FormPatch, { draft }): Promise<FormPatchOutcome> {
      const merged = toForm({ ...draft, ...patch.data });
      // Only what the patch touched is its fault: a hand-typed bad value elsewhere stays the
      // page's to flag. A window without a cap is the cap's error, so a window patch owns it.
      const touched = new Set<BookingRulesField>(Object.keys(patch.data) as BookingRulesField[]);
      if (touched.has("pacingMinutes")) touched.add("pacingCovers");
      const errors = Object.fromEntries(
        invalidBookingRules(merged)
          .filter((field) => touched.has(field))
          .map((field) => [field, b.t(`availability.bookingRules.invalid.${key(field, merged)}`)])
      );
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data: patch.data };
    },
    commit(data) {
      const changes = Object.fromEntries(Object.entries(data).filter(([k]) => isField(k)));
      b.setForm((current) => ({ ...current, ...changes }));
    },
  };
}

/** The flat strings as the page's form; a field the strings lack is "not set". */
const toForm = (values: Record<string, string>): BookingRulesForm => ({
  daysAhead: values.daysAhead ?? "",
  noticeHours: values.noticeHours ?? "",
  largestParty: values.largestParty ?? "",
  bookingLength: values.bookingLength ?? "",
  pacingCovers: values.pacingCovers ?? "",
  pacingMinutes: values.pacingMinutes ?? "",
});

const isField = (key: string): key is BookingRulesField =>
  (FIELDS as readonly string[]).includes(key);

/** An empty cap with a window set is its own message, not a range error (as the page does). */
const key = (field: BookingRulesField, form: BookingRulesForm) =>
  field === "pacingCovers" && form.pacingCovers.trim() === "" ? "pacingNeedsCap" : field;
