import { formatDate, formatTime } from "./FieldWidget.js";

/** A whole `Label: value` entry holding an ISO date or a 24-hour time, as `abandonNote` writes it. */
const NOTE_DATE_OR_TIME =
  /(: )(\d{4}-\d{2}-\d{2}|(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(?=, |\. )/g;

/**
 * A message's note as staff read it. The stored note keeps the raw values, because
 * it is also what the model is sent.
 */
export function noteText(note: string, locale = "en-US"): string {
  return note.replace(
    NOTE_DATE_OR_TIME,
    (_match, lead: string, value: string) =>
      `${lead}${value.includes("-") ? formatDate(value, locale, "medium") : formatTime(value, locale)}`
  );
}
