import type { TFunction } from "i18next";
import type { RejectedOutcome } from "./form-chat-stream.js";

const FIELD_LABEL_KEYS = {
  guestId: "formChat.fields.guestId",
  guestName: "formChat.fields.guestName",
  guestEmail: "formChat.fields.guestEmail",
  guestPhone: "formChat.fields.guestPhone",
  partySize: "formChat.fields.partySize",
  date: "formChat.fields.date",
  startTime: "formChat.fields.startTime",
  endTime: "formChat.fields.endTime",
  tableId: "formChat.fields.tableId",
  occasion: "formChat.fields.occasion",
  seatingPreference: "formChat.fields.seatingPreference",
  notes: "formChat.fields.notes",
  name: "formChat.fields.name",
  email: "formChat.fields.email",
  phone: "formChat.fields.phone",
  tags: "formChat.fields.tags",
  dietaryRestrictions: "formChat.fields.dietaryRestrictions",
  daysAhead: "formChat.fields.daysAhead",
  noticeHours: "formChat.fields.noticeHours",
  largestParty: "formChat.fields.largestParty",
  bookingLength: "formChat.fields.bookingLength",
  pacingCovers: "formChat.fields.pacingCovers",
  pacingMinutes: "formChat.fields.pacingMinutes",
  service: "formChat.fields.service",
  services: "formChat.fields.services",
  opens: "formChat.fields.opens",
  lastSeating: "formChat.fields.lastSeating",
  closes: "formChat.fields.closes",
  days: "formChat.fields.days",
  startsOn: "formChat.fields.startsOn",
  endsOn: "formChat.fields.endsOn",
  dates: "formChat.fields.dates",
  message: "formChat.fields.message",
  what: "formChat.fields.what",
  channels: "formChat.fields.channels",
  when: "formChat.fields.when",
  from: "formChat.fields.from",
  to: "formChat.fields.to",
  staffNote: "formChat.fields.staffNote",
  guestMessage: "formChat.fields.guestMessage",
} as const;

/** "Party size: must be a whole number" when the field has a label, else the message alone. */
export function describeErrors(errors: RejectedOutcome["errors"], t: TFunction): string {
  return Object.entries(errors)
    .map(([field, message]) => {
      const labelKey = FIELD_LABEL_KEYS[field as keyof typeof FIELD_LABEL_KEYS];
      return labelKey ? `${t(labelKey)}: ${message}` : message;
    })
    .join("; ");
}
