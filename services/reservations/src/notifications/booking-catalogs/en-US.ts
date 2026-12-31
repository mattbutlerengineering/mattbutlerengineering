import type { BookingCatalog } from "./types.js";

const at = (venue: string | null) => (venue ? ` at ${venue}` : "");

/** "Ana, your table…", or "Your table…" when a long name would not fit one message. */
const greeted = (name: string | null, text: string) => [
  `${name ?? "Guest"}, ${text}`,
  text.charAt(0).toUpperCase() + text.slice(1),
];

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
  waitlist: {
    addedSms: ({ name, venue, position, waitMinutes }) => {
      const wait = waitMinutes === null ? "estimate unavailable" : `est. ${waitMinutes} min wait`;
      return greeted(
        name,
        `you're #${position}${at(venue)}, ${wait}. We'll text when your table is ready.`
      );
    },
    movedSms: ({ name, venue, position, waitMinutes }) => {
      const wait = waitMinutes === null ? "" : `, est. ${waitMinutes} min`;
      return greeted(name, `update: you're now #${position}${at(venue)}${wait}.`);
    },
    readySms: ({ name, venue }) =>
      greeted(name, `your table${at(venue)} is ready! Please check in within 5 minutes.`),
    readyEmail: {
      subject: (venue) => `Your table at ${venue ?? "the restaurant"} is ready`,
      title: "Your table is ready",
      heading: (venue) => `Your table at ${venue ?? "the restaurant"} is ready`,
      hello: (name) => (name ? `Hi ${name},` : "Hi,"),
      body: "Please check in with the host stand now — we can only hold your table for a few minutes.",
    },
  },
  timeOfferSms: ({ name, venue, date, time, party, url }) => [
    `${name ?? "Guest"}, a table opened at ${venue} for ${date} at ${time} (party of ${party}). Claim within 30 min: ${url}`,
    `${name ?? "Guest"}, table open at ${venue} ${date} ${time}. Claim in 30 min: ${url}`,
    `${venue} ${date} ${time}: ${url}`,
  ],
  event: {
    subject: {
      proposal: (venue) => `Your event proposal from ${venue}`,
      confirmation: (venue) => `Your event at ${venue} is confirmed`,
      reminder: (venue) => `Reminder: your event at ${venue}`,
      declined: (venue) => `Your event request at ${venue}`,
    },
    hello: (name) => `Hi ${name},`,
    proposal: (f) =>
      `${f.venue} has put together a proposal for your party of ${f.party} on ${f.date}.`,
    proposalLink: "View and answer your proposal",
    proposalLinkNote: "The link works for 14 days and is only for you.",
    confirmation: (f) =>
      `Your event at ${f.venue} is confirmed for a party of ${f.party} on ${f.date}${f.time ? ` at ${f.time}` : ""}.`,
    deposit: (amount) => `We received your ${amount} deposit.`,
    depositTerms: (terms) =>
      terms
        ? `Cancel the whole event at least ${terms.freeHours} ${terms.freeHours === 1 ? "hour" : "hours"} before it starts and you get the deposit back in full. Cancel later and the venue may keep ${terms.lateFee}. If you don't come, it may keep the whole deposit.`
        : "Cancel the whole event before it starts and you get the deposit back in full. If you don't come, the venue may keep it.",
    reminder: (f) =>
      `${f.venue} is expecting your party of ${f.party} on ${f.date}${f.time ? ` at ${f.time}` : ""}.`,
    declined: (f) => `${f.venue} can't host your party of ${f.party} on ${f.date}.`,
    toChange: (venue) => `To change anything, contact ${venue}.`,
  },
  slotAlert: {
    subject: (venue) => `A table just opened at ${venue}`,
    hello: (name) => `Hi ${name},`,
    opened: (f) =>
      `Good news! A table for ${f.party === 1 ? "1 guest" : `${f.party} guests`} just opened at <strong>${f.venue}</strong> on ${f.date} at ${f.time}.`,
    held: (minutes) =>
      `We are holding this table for you for ${minutes} minutes. Complete your booking before the hold expires:`,
    claim: "Claim your table",
    sms: (f) =>
      `${f.venue}: A table for ${f.party} opened on ${f.date} at ${f.time}. Held for ${f.minutes} min — claim now: ${f.url}`,
  },
};
