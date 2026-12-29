import type { BookingCatalog } from "./types.js";

export const enUS: BookingCatalog = {
  locale: "en-US",
  heading: {
    confirmation: "Your reservation is confirmed",
    reminder: "Your reservation is coming up",
    modified: "Your reservation has been updated",
    cancelled: "Your reservation has been cancelled",
  },
  subject: {
    confirmation: (venue) => `Reservation Confirmed — ${venue}`,
    reminder: (venue) => `Reminder: Reservation at ${venue}`,
    modified: (venue) => `Updated: Reservation at ${venue}`,
    cancelled: (venue) => `Cancelled: Reservation at ${venue}`,
  },
  when: (date, time) => `${date} at ${time}`,
  party: (size) => `Party of ${size}`,
  manageLink: "Modify or Cancel",
  calendar: {
    summary: (venue) => `Reservation at ${venue}`,
    cancelledSummary: (venue) => `CANCELLED: Reservation at ${venue}`,
    guest: (name) => `Guest: ${name}`,
  },
  reminderSms: ({ name, venue, date, time, party, url }) => [
    `${name ?? "Guest"}, reminder: ${venue} ${date} at ${time} for ${party}. Manage: ${url}`,
    `${name ?? "Guest"}, reminder: ${venue} ${date} ${time}. Manage: ${url}`,
    `${venue} ${date} ${time}: ${url}`,
  ],
  timeUpgrade: {
    subject: (venue, date) => `Updated time: ${venue} on ${date}`,
    heading: "Your reservation time has moved",
    hello: (name) => (name ? `Hi ${name},` : "Hello,"),
    body: (f) =>
      `Your reservation at <strong>${f.venue}</strong> for a party of ${f.party} on <strong>${f.date}</strong> has moved as requested:`,
    previousTime: "Previous time:",
    newTime: "New time:",
    calendarAttached: "An updated calendar invitation is attached.",
    manageLink: "View or manage your reservation",
    sms: (f) =>
      `${f.venue}: reservation moved for ${f.date} (party of ${f.party}) from ${f.previous} to ${f.next}.${f.url ? ` Manage: ${f.url}` : ""}`,
  },
  thankYou: {
    subject: (venue) => `Thank you for visiting ${venue}!`,
    title: (venue) => `Thank you for visiting ${venue}`,
    heading: (name) => `Thank you, ${name ?? "Guest"}!`,
    visited: (venue, date) => `We loved having you at <strong>${venue}</strong> on ${date}.`,
    seeYouAgain: "We hope to see you again soon.",
    bookAgain: (venue) => `Book again at ${venue}`,
    privateFeedback: "Tell the team privately about your visit",
    shareFeedback: (link) => `${link("Share your feedback")} — it helps us improve.`,
    unsubscribe: (link) => `${link("Unsubscribe")} from post-visit emails.`,
  },
  winBack: {
    subject: (name) => `We miss you, ${name}!`,
    hello: (name) => `Hi ${name},`,
    body: (venue) =>
      `It&apos;s been a while since we&apos;ve seen you at ${venue}. We&apos;d love to welcome you back — book your next visit any time.`,
    bookAgain: (venue) => `Book again at ${venue}`,
    sms: ({ name, venue, url }) => [
      `${name ?? "Guest"}, we miss you at ${venue}! Book again: ${url}`,
      `We miss you at ${venue}! Book again: ${url}`,
      `${venue}: ${url}`,
    ],
  },
};
