import type { BookingCatalog } from "./types.js";

const people = (size: number) => (size === 1 ? "1 persona" : `${size} personas`);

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
  party: people,
  manageLink: "Modificar o cancelar",
  calendar: {
    summary: (venue) => `Reservación en ${venue}`,
    cancelledSummary: (venue) => `CANCELADA: Reservación en ${venue}`,
    guest: (name) => `A nombre de: ${name}`,
  },
  reminderSms: ({ name, venue, date, time, party, url }) => {
    const lead = name ? `${name}, recordatorio` : "Recordatorio";
    return [
      `${lead}: ${venue}, ${date}, ${time}, ${people(party)}. Administra: ${url}`,
      `${lead}: ${venue}, ${date}, ${time}. Administra: ${url}`,
      `${venue}, ${date}, ${time}: ${url}`,
    ];
  },
  timeUpgrade: {
    subject: (venue, date) => `Nuevo horario: ${venue}, ${date}`,
    heading: "El horario de tu reservación cambió",
    hello: (name) => (name ? `Hola, ${name}:` : "Hola:"),
    body: (f) =>
      `Tu reservación en <strong>${f.venue}</strong> para ${people(f.party)} el <strong>${f.date}</strong> cambió de horario, como lo pediste:`,
    previousTime: "Horario anterior:",
    newTime: "Nuevo horario:",
    calendarAttached: "Adjuntamos la invitación de calendario actualizada.",
    manageLink: "Ver o administrar tu reservación",
    sms: (f) =>
      `${f.venue}: tu reservación del ${f.date} (${people(f.party)}) cambió de ${f.previous} a ${f.next}.${f.url ? ` Administra: ${f.url}` : ""}`,
  },
};
