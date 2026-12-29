import type { TFunction } from "i18next";
import { partyFitsTable } from "@mbe/types";
import type { Occasion, SeatingPreference, Table } from "@mbe/types";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import { OCCASIONS, SEATINGS } from "../form-chat/form-chat-options.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import { endTimeError, partySizeError } from "./edit-reservation-rules.js";

/**
 * The edit-reservation drawer's side of the form chat. Policy only: the drawer hands in its
 * current values and its own setters, and nothing here saves anything.
 *
 * A patch is checked as the merged draft it would land on (patched values over the values in the
 * form right now), with the drawer's own rules. Values already in the form that depend on a patched
 * field (the end against the start, the table against the party) are checked again when the patch
 * moves what they depend on, and a table the form does not know fails closed.
 */

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_NOTES_CHARS = 500;

/** The fields react-hook-form owns in the drawer. */
export type EditFormValueField = "startTime" | "endTime" | "partySize" | "notes";
const FORM_VALUE_FIELDS: readonly EditFormValueField[] = [
  "startTime",
  "endTime",
  "partySize",
  "notes",
];

export interface EditReservationBindings {
  tables: readonly Table[];
  /** The drawer's values right now, as flat strings. */
  draft: Record<string, string>;
  t: TFunction;
  formatLocalTime: (hhmm: string) => string;
  /** True when `end` falls on the service's next calendar day relative to `start` (ADR-029). */
  isEndNextDay: (start: string, end: string) => boolean;
  /** The end the form moves to with `start`; undefined once someone set the end themselves. */
  endFor: (start: string) => string | undefined;
  setFormValue: (name: EditFormValueField, value: string) => void;
  setTableId: (id: string) => void;
  setOccasion: (occasion: Occasion) => void;
  setSeatingPreference: (preference: SeatingPreference) => void;
}

type Errors = Record<string, string>;

function timeErrors(data: Record<string, string>, b: EditReservationBindings): Errors {
  const errors: Errors = {};
  for (const field of ["startTime", "endTime"] as const) {
    const value = data[field];
    if (value !== undefined && !CLOCK.test(value))
      errors[field] = b.t("formChat.editReservation.time");
  }
  return errors;
}

/** The end must still be after the start when the patch moved either one. */
function orderError(
  data: Record<string, string>,
  merged: Record<string, string>,
  b: EditReservationBindings
): Errors {
  if (data.startTime === undefined && data.endTime === undefined) return {};
  const verdict = endTimeError(
    merged.startTime ?? "",
    merged.endTime ?? "",
    b.t,
    b.isEndNextDay(merged.startTime ?? "", merged.endTime ?? "")
  );
  if (verdict === true) return {};
  const detail = b.t("formChat.editReservation.endNotAfterStart", {
    end: b.formatLocalTime(merged.endTime ?? ""),
    start: b.formatLocalTime(merged.startTime ?? ""),
  });
  return { [data.endTime !== undefined ? "endTime" : "startTime"]: `${verdict} ${detail}` };
}

/** The table must be one the form offers and must seat the party, whichever of the two moved. */
function tableErrors(
  data: Record<string, string>,
  merged: Record<string, string>,
  b: EditReservationBindings
): Errors {
  if (data.partySize === undefined && data.tableId === undefined) return {};
  const size = Number(merged.partySize);
  const table = b.tables.find((candidate) => candidate.id === merged.tableId);
  if (table?.isActive && partyFitsTable(table, size)) return {};
  const key = data.tableId !== undefined ? "tableId" : "partySize";
  return { [key]: b.t("formChat.editReservation.tableUnavailable", { size: merged.partySize }) };
}

function choiceErrors(
  data: Record<string, string>,
  draft: Record<string, string>,
  b: EditReservationBindings
): Errors {
  const errors: Errors = {};
  const notAnOption = b.t("formChat.editReservation.notAnOption");
  if (data.occasion !== undefined && !OCCASIONS.includes(data.occasion))
    errors.occasion = notAnOption;
  if (data.seatingPreference !== undefined && !SEATINGS.includes(data.seatingPreference)) {
    errors.seatingPreference = notAnOption;
  }
  // The patch replaces the note, and the chat reads only this much of the held one (#14611).
  const longest = Math.max(data.notes?.length ?? 0, draft.notes?.length ?? 0);
  if (data.notes !== undefined && longest > MAX_NOTES_CHARS) {
    errors.notes = b.t("formChat.editReservation.notesTooLong", { max: MAX_NOTES_CHARS });
  }
  return errors;
}

export function createEditReservationChatAdapter(b: EditReservationBindings): FormChatAdapter {
  return {
    form: "editReservation",
    draftOf: () => b.draft,
    async validate(patch: FormPatch, { draft }): Promise<FormPatchOutcome> {
      const { data } = patch;
      const shape = timeErrors(data, b);
      const movedEnd = data.startTime && !shape.startTime ? b.endFor(data.startTime) : undefined;
      const merged = { ...draft, ...(movedEnd ? { endTime: movedEnd } : {}), ...data };
      const partyVerdict =
        data.partySize === undefined ? true : partySizeError(data.partySize, b.t);
      // The merged-value checks run only when their inputs passed their own shape rule.
      const times = !shape.startTime && !shape.endTime ? orderError(data, merged, b) : {};
      const table = partyVerdict === true ? tableErrors(data, merged, b) : {};
      const errors: Errors = {
        ...table,
        ...times,
        ...shape,
        ...(partyVerdict === true ? {} : { partySize: partyVerdict }),
        ...choiceErrors(data, draft, b),
      };
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data };
    },
    commit(data) {
      for (const field of FORM_VALUE_FIELDS) {
        const value = data[field];
        if (value !== undefined) b.setFormValue(field, value);
      }
      if (data.tableId !== undefined) b.setTableId(data.tableId);
      if (data.occasion !== undefined) b.setOccasion(data.occasion as Occasion);
      if (data.seatingPreference !== undefined)
        b.setSeatingPreference(data.seatingPreference as SeatingPreference);
    },
  };
}
