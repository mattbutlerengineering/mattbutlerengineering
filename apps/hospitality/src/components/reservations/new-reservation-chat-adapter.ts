import type { TFunction } from "i18next";
import {
  partyFitsTable,
  type Guest,
  type Occasion,
  type SeatingPreference,
  type Table,
} from "@mbe/types";
import type { useApiClient } from "../../hooks/useApiClient.js";
import { wallTimeInputValue } from "../../utils/venue-wall-time.js";
import { isValidGuestEmail } from "../booking-widget/guest-email.js";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";

/**
 * The new-reservation dialog's side of the form chat. Policy only: the dialog hands in its
 * current values and its own setters, and nothing here saves anything.
 *
 * A patch passes the form's own rules, and a time must also be an open slot for the patched date
 * and party size (the form has no opening-hours validator, so the chat checks the same open
 * times the dialog suggests). A failed lookup fails closed: no time is filled.
 */

const PARTY_SIZES = { min: 1 };
const OCCASIONS = ["birthday", "anniversary", "business", "date_night", "other", "none"];
const SEATINGS = ["booth", "patio", "bar", "window", "quiet", "no_preference"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The fields react-hook-form owns in the dialog. */
export type FormValueField = "guestName" | "guestEmail" | "guestPhone" | "date" | "startTime";
const FORM_VALUE_FIELDS: readonly FormValueField[] = [
  "date",
  "startTime",
  "guestName",
  "guestEmail",
  "guestPhone",
];

type Api = Pick<ReturnType<typeof useApiClient>, "availability" | "guests">;

export interface NewReservationBindings {
  venueId: string;
  timeZone: string;
  tables: readonly Table[];
  /** The dialog's values right now, as flat strings (`guestId` is the picked guest's id). */
  draft: Record<string, string>;
  api: Api;
  /** Guests `validate` resolved, so `commit` can hand the same one to the dialog's pick. */
  guestCache: Map<string, Guest>;
  t: TFunction;
  formatCalendarDate: (date: string, options: Intl.DateTimeFormatOptions) => string;
  formatLocalTime: (hhmm: string) => string;
  setFormValue: (name: FormValueField, value: string) => void;
  handlePartySizeChange: (size: number) => void;
  setTableId: (id: string) => void;
  setOccasion: (occasion: Occasion) => void;
  setSeatingPreference: (preference: SeatingPreference) => void;
  handlePick: (guest: Guest) => void;
}

type Errors = Record<string, string>;

/** A `YYYY-MM-DD` that exists on the calendar: 2026-02-31 matches the shape but not the year. */
function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** The form's own shape rules, applied to the patched fields only. */
function shapeErrors(
  data: Record<string, string>,
  merged: Record<string, string>,
  b: NewReservationBindings
): Errors {
  const errors: Errors = {};
  const size = Number(merged.partySize);
  if (data.partySize !== undefined) {
    const ok = Number.isInteger(size) && size >= PARTY_SIZES.min;
    if (!ok) errors.partySize = b.t("formChat.newReservation.partySize");
  }
  if (data.date !== undefined && !isRealDay(data.date)) {
    errors.date = b.t("formChat.newReservation.date");
  }
  if (data.startTime !== undefined && !CLOCK.test(data.startTime)) {
    errors.startTime = b.t("formChat.newReservation.startTime");
  }
  if (data.tableId !== undefined) {
    const table = b.tables.find((t) => t.id === data.tableId);
    if (!table?.isActive || !partyFitsTable(table, size)) {
      errors.tableId = b.t("formChat.newReservation.tableUnavailable", { size: merged.partySize });
    }
  }
  if (data.occasion !== undefined && !OCCASIONS.includes(data.occasion)) {
    errors.occasion = b.t("formChat.newReservation.notAnOption");
  }
  if (data.seatingPreference !== undefined && !SEATINGS.includes(data.seatingPreference)) {
    errors.seatingPreference = b.t("formChat.newReservation.notAnOption");
  }
  if (data.guestEmail && !isValidGuestEmail(data.guestEmail.trim())) {
    errors.guestEmail = b.t("newReservation.emailInvalid");
  }
  return errors;
}

/** The open `HH:mm` times for the patched date and party, or null when the lookup failed. */
async function openTimes(date: string, size: number, b: NewReservationBindings) {
  try {
    const slots = await b.api.availability.getTimeSlots({
      venueId: b.venueId,
      date,
      partySize: size,
    });
    return slots.filter((s) => s.available).map((s) => wallTimeInputValue(s.time, b.timeZone));
  } catch {
    return null;
  }
}

async function slotError(merged: Record<string, string>, b: NewReservationBindings) {
  const times = await openTimes(merged.date ?? "", Number(merged.partySize), b);
  if (times === null) return b.t("formChat.newReservation.slotLookupFailed");
  const time = merged.startTime ?? "";
  if (times.includes(time)) return undefined;
  const day = b.formatCalendarDate(merged.date ?? "", { weekday: "long" });
  const shown = b.formatLocalTime(time);
  return times.length === 0
    ? b.t("formChat.newReservation.noSlotNone", { time: shown, day })
    : b.t("formChat.newReservation.noSlot", {
        time: shown,
        day,
        times: times.map((hhmm) => b.formatLocalTime(hhmm)).join(", "),
      });
}

async function guestError(id: string, b: NewReservationBindings): Promise<string | undefined> {
  try {
    b.guestCache.set(id, await b.api.guests.get(id));
    return undefined;
  } catch {
    return b.t("formChat.newReservation.guestLookupFailed");
  }
}

export function createNewReservationChatAdapter(b: NewReservationBindings): FormChatAdapter {
  return {
    form: "newReservation",
    draftOf: () => b.draft,
    // Picking a guest prefills their name and contact fields; the summary counts that as one.
    fieldGroup: (field) => (field.startsWith("guest") ? "guest" : field),
    async validate(patch: FormPatch, { draft }): Promise<FormPatchOutcome> {
      const { data } = patch;
      const merged = { ...draft, ...data };
      const errors = shapeErrors(data, merged, b);
      if (data.guestId) {
        const error = await guestError(data.guestId, b);
        if (error) errors.guestId = error;
      }
      // The slot lookup needs a well-formed date, party and time. A time already in the form is
      // checked again when the patch moves the date or the party, since open slots depend on both.
      const lookupReady = !errors.date && !errors.partySize && !errors.startTime;
      const slotContextMoved = data.date !== undefined || data.partySize !== undefined;
      const timeToCheck = data.startTime !== undefined || (slotContextMoved && !!merged.startTime);
      if (timeToCheck && lookupReady) {
        const error = await slotError(merged, b);
        if (error) errors.startTime = error;
      }
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data };
    },
    commit(data) {
      // Party size first: the form re-picks the table for it, so an explicit table written after
      // it wins over the automatic one.
      if (data.partySize !== undefined) b.handlePartySizeChange(Number(data.partySize));
      if (data.tableId !== undefined) b.setTableId(data.tableId);
      if (data.occasion !== undefined) b.setOccasion(data.occasion as Occasion);
      if (data.seatingPreference !== undefined)
        b.setSeatingPreference(data.seatingPreference as SeatingPreference);
      const guest = data.guestId ? b.guestCache.get(data.guestId) : undefined;
      if (guest) b.handlePick(guest);
      for (const field of FORM_VALUE_FIELDS) {
        const value = data[field];
        if (value !== undefined) b.setFormValue(field, value);
      }
    },
  };
}
