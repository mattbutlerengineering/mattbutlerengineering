import type { TFunction } from "i18next";
import { GUEST_MESSAGE_MAX_LENGTH } from "@mbe/types";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import {
  whenIsComplete,
  type BookingChannel,
  type CloseForm,
  type CloseWhat,
  type CloseWhen,
} from "./close-draft.js";

/**
 * The Close dialog's side of the form chat, Step 1 only. Policy only: the dialog hands in its form
 * and its own edit handler, and nothing here saves anything or moves to Step 2, where the
 * Manager decides what happens to bookings. The chat sets what is closed (the venue, one service,
 * or booking channels) and when (tonight, one date, a range, or until reopened). It does not
 * set a start time, several dates, repeats or a section: those stay on the form.
 */

export interface CloseServiceOption {
  readonly id: string;
  readonly name: string;
}

export interface CloseBindings {
  readonly form: CloseForm;
  /** Today on the venue clock: nothing can be closed before it. */
  readonly today: string;
  readonly t: TFunction;
  /** A save is in flight: it sends what was chosen, so nothing may change the form meanwhile. */
  readonly busy: boolean;
  /** The venue's services the dialog offers (not archived). */
  readonly services: readonly CloseServiceOption[];
  /** The dialog's own edit handler: it voids decisions made for a different request. */
  readonly onChange: (next: CloseForm) => void;
}

const WHATS = ["venue", "service", "booking"] as const;
const WHENS = ["tonight", "date", "range", "until-reopen"] as const;
const CHANNELS: readonly BookingChannel[] = ["online", "phone", "waitlist"];

type Data = Record<string, string>;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A `YYYY-MM-DD` that exists on the calendar: 2026-02-31 has the shape but not the day. */
function isRealDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function channelsOf(value: string): BookingChannel[] | null {
  const names = value.split(",").map((n) => n.trim());
  return names.every((n) => (CHANNELS as readonly string[]).includes(n))
    ? (names as BookingChannel[])
    : null;
}

function whatOf(form: CloseForm, data: Data, services: readonly CloseServiceOption[]): CloseWhat {
  const kind = data.what ?? (data.service !== undefined ? "service" : undefined);
  const channels = data.channels === undefined ? null : channelsOf(data.channels);
  const resolved = kind ?? (channels ? "booking" : form.what.kind);
  if (resolved === "service") {
    const named =
      data.service === undefined
        ? undefined
        : services.find((s) => sameName(s.name, data.service!));
    if (named) return { kind: "service", serviceId: named.id };
    return form.what.kind === "service" && data.service === undefined
      ? form.what
      : { kind: "service", serviceId: "" };
  }
  if (resolved === "booking") {
    const types =
      channels ?? (form.what.kind === "booking" ? form.what.types : ["online" as const]);
    return { kind: "booking", types };
  }
  return resolved === "venue" ? { kind: "venue" } : form.what;
}

const dateOf = (when: CloseWhen): string => (when.kind === "date" ? when.date : "");
const fromOf = (when: CloseWhen): string =>
  when.kind === "range" || when.kind === "until-reopen" || when.kind === "repeats" ? when.from : "";
const toOf = (when: CloseWhen): string =>
  when.kind === "range" || when.kind === "repeats" ? when.to : "";

function whenOf(form: CloseForm, data: Data, today: string): CloseWhen {
  const touched =
    data.when !== undefined ||
    data.date !== undefined ||
    data.from !== undefined ||
    data.to !== undefined;
  if (!touched) return form.when;
  const kind =
    data.when ??
    (data.date !== undefined
      ? "date"
      : form.when.kind === "until-reopen"
        ? "until-reopen"
        : "range");
  const date = data.date ?? dateOf(form.when);
  const from = data.from ?? fromOf(form.when);
  const to = data.to ?? toOf(form.when);
  switch (kind) {
    case "tonight":
      return { kind: "tonight" };
    case "date":
      return { kind: "date", date };
    case "until-reopen":
      return { kind: "until-reopen", from: from || today };
    default:
      return { kind: "range", from, to };
  }
}

function closeFormWithPatch(
  b: Pick<CloseBindings, "form" | "today" | "services">,
  data: Data
): CloseForm {
  const { form } = b;
  return {
    ...form,
    what: whatOf(form, data, b.services),
    when: whenOf(form, data, b.today),
    staffNote: data.staffNote ?? form.staffNote,
    guestMessage: data.guestMessage ?? form.guestMessage,
  };
}

function errorsFor(data: Data, next: CloseForm, b: CloseBindings): Record<string, string> {
  const t = b.t;
  const errors: Record<string, string> = {};
  if (data.what !== undefined && !(WHATS as readonly string[]).includes(data.what)) {
    errors.what = t("formChat.close.whatNotOffered");
  }
  if (data.when !== undefined && !(WHENS as readonly string[]).includes(data.when)) {
    errors.when = t("formChat.close.whenNotOffered");
  }
  if (
    next.what.kind === "service" &&
    next.what.serviceId === "" &&
    (data.what !== undefined || data.service !== undefined)
  ) {
    const names = b.services.map((s) => s.name).join(", ");
    errors.service = t(
      data.service === undefined ? "formChat.close.serviceNeeded" : "formChat.close.serviceUnknown",
      { names }
    );
  }
  if (data.channels !== undefined && channelsOf(data.channels) === null) {
    errors.channels = t("formChat.close.channelsInvalid");
  }
  for (const key of ["date", "from", "to"] as const) {
    const value = data[key];
    if (value === undefined || value === "") continue;
    if (!isRealDay(value)) errors[key] = t("formChat.close.notADate", { value });
    else if (value < b.today) errors[key] = t("formChat.close.pastDate", { value });
  }
  const { when } = next;
  if (
    Object.keys(errors).length === 0 &&
    when.kind === "range" &&
    when.from &&
    when.to &&
    when.to < when.from
  ) {
    errors.to = t("formChat.close.endBeforeStart");
  }
  if (
    data.guestMessage !== undefined &&
    data.guestMessage.trim().length > GUEST_MESSAGE_MAX_LENGTH
  ) {
    errors.guestMessage = t("formChat.close.messageTooLong", { max: GUEST_MESSAGE_MAX_LENGTH });
  }
  // The form's own Next gate (validateClose, via whenIsComplete) would flag an incomplete when;
  // mirror that here so the chat refuses it too, instead of silently applying it (#10862).
  const whenTouched =
    data.when !== undefined ||
    data.date !== undefined ||
    data.from !== undefined ||
    data.to !== undefined;
  if (whenTouched && Object.keys(errors).length === 0 && !whenIsComplete(when, b.today)) {
    errors.when = t("formChat.close.whenIncomplete");
  }
  return errors;
}

export function createCloseChatAdapter(b: CloseBindings): FormChatAdapter {
  const { form } = b;
  const serviceName = form.what.kind === "service" ? form.what.serviceId : "";
  return {
    form: "closeVenue",
    draftOf: () => ({
      what: form.what.kind,
      service: b.services.find((s) => s.id === serviceName)?.name ?? "",
      channels: form.what.kind === "booking" ? form.what.types.join(",") : "",
      when: form.when.kind,
      date: dateOf(form.when),
      from: fromOf(form.when),
      to: toOf(form.when),
      staffNote: form.staffNote,
      guestMessage: form.guestMessage,
    }),
    async validate(patch: FormPatch): Promise<FormPatchOutcome> {
      if (b.busy) return { kind: "rejected", errors: { when: b.t("formChat.close.busy") } };
      const errors = errorsFor(patch.data, closeFormWithPatch(b, patch.data), b);
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data: patch.data };
    },
    commit(data) {
      b.onChange(closeFormWithPatch(b, data));
    },
  };
}
