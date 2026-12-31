import type { FormPatchOutcome } from "./form-chat-stream.js";

/**
 * The seam between the shared form chat and one staff form. The form owns its adapter: it
 * reads its draft as flat strings, validates a patch against its own rules, and writes an
 * accepted patch through its own setters. The chat never saves; the form's save button
 * stays the only write.
 */

/** The forms the chat can fill; the same ids the server route takes. */
export const FORM_IDS = [
  "newReservation",
  "walkIn",
  "editReservation",
  "guest",
  "bookingRules",
  "regularHours",
  "seasonalHours",
  "specialDates",
  "closeVenue",
] as const;

export type FormId = (typeof FORM_IDS)[number];

/** The fields a patch may set on each form (mirrors the server's `FORM_FIELDS`). */
export const FORM_PATCH_FIELDS: Readonly<Record<FormId, readonly string[]>> = {
  newReservation: [
    "guestId",
    "guestName",
    "guestEmail",
    "guestPhone",
    "partySize",
    "date",
    "startTime",
    "tableId",
    "occasion",
    "seatingPreference",
  ],
  walkIn: ["guestId", "guestName", "partySize", "tableId", "occasion", "seatingPreference"],
  editReservation: [
    "startTime",
    "endTime",
    "partySize",
    "tableId",
    "notes",
    "occasion",
    "seatingPreference",
  ],
  guest: ["name", "email", "phone", "notes", "tags", "dietaryRestrictions"],
  bookingRules: [
    "daysAhead",
    "noticeHours",
    "largestParty",
    "bookingLength",
    "pacingCovers",
    "pacingMinutes",
  ],
  regularHours: ["service", "opens", "lastSeating", "closes", "days"],
  seasonalHours: [
    "service",
    "opens",
    "lastSeating",
    "closes",
    "days",
    "name",
    "startsOn",
    "endsOn",
  ],
  specialDates: ["dates", "message"],
  closeVenue: [
    "what",
    "service",
    "channels",
    "when",
    "date",
    "from",
    "to",
    "staffNote",
    "guestMessage",
  ],
};

export interface FormPatch {
  form: FormId;
  data: Record<string, string>;
}

export interface FormChatAdapter {
  readonly form: FormId;
  /** The form's current values as flat strings, hand edits included. */
  draftOf(): Record<string, string>;
  /**
   * Checks a shape-checked patch against the form's own rules, given the draft it would land
   * on. Async because some checks call the API. Throwing is treated as a rejection.
   */
  validate(patch: FormPatch, ctx: { draft: Record<string, string> }): Promise<FormPatchOutcome>;
  /** Maps a field to the group it is counted under in the summary; default: its own name. */
  readonly fieldGroup?: (field: string) => string;
  /** Writes an accepted patch through the form's own setters, in the form's required order. */
  commit(data: Record<string, string>): void;
}
