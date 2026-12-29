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
};
