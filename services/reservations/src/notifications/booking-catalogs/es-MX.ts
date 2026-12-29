import type { BookingCatalog } from "./types.js";

export const esMX: BookingCatalog = {
  locale: "es-MX",
  heading: {
    confirmation: "Tu reservación está confirmada",
    reminder: "Tu reservación se acerca",
    modified: "Tu reservación se actualizó",
    cancelled: "Tu reservación se canceló",
  },
  subject: {
    confirmation: (venue) => `Reservación confirmada — ${venue}`,
    reminder: (venue) => `Recordatorio: reservación en ${venue}`,
    modified: (venue) => `Cambio en tu reservación en ${venue}`,
    cancelled: (venue) => `Cancelada: reservación en ${venue}`,
  },
  when: (date, time) => `${date}, ${time}`,
  party: (size) => (size === 1 ? "1 persona" : `${size} personas`),
  manageLink: "Modificar o cancelar",
  calendar: {
    summary: (venue) => `Reservación en ${venue}`,
    cancelledSummary: (venue) => `CANCELADA: Reservación en ${venue}`,
    guest: (name) => `A nombre de: ${name}`,
  },
};
