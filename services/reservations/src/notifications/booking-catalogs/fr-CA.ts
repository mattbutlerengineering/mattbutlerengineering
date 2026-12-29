import type { BookingCatalog } from "./types.js";

const people = (size: number) => (size === 1 ? "1 personne" : `${size} personnes`);

export const frCA: BookingCatalog = {
  locale: "fr-CA",
  heading: {
    confirmation: "Votre réservation est confirmée",
    reminder: "Votre réservation approche",
    modified: "Votre réservation a été modifiée",
    cancelled: "Votre réservation est annulée",
  },
  subject: {
    confirmation: (venue) => `Réservation confirmée — ${venue}`,
    reminder: (venue) => `Rappel : réservation chez ${venue}`,
    modified: (venue) => `Modifiée : réservation chez ${venue}`,
    cancelled: (venue) => `Annulée : réservation chez ${venue}`,
  },
  when: (date, time) => `${date} à ${time}`,
  party: people,
  manageLink: "Modifier ou annuler",
  calendar: {
    summary: (venue) => `Réservation chez ${venue}`,
    cancelledSummary: (venue) => `ANNULÉE : Réservation chez ${venue}`,
    guest: (name) => `Au nom de : ${name}`,
  },
  reminderSms: ({ name, venue, date, time, party, url }) => {
    const lead = name ? `${name}, rappel` : "Rappel";
    return [
      `${lead} : ${venue}, ${date} à ${time}, ${people(party)}. Gérez : ${url}`,
      `${lead} : ${venue}, ${date} à ${time}. Gérez : ${url}`,
      `${venue}, ${date} à ${time} : ${url}`,
    ];
  },
  timeUpgrade: {
    subject: (venue, date) => `Nouvelle heure : ${venue}, ${date}`,
    heading: "L'heure de votre réservation a changé",
    hello: (name) => (name ? `Bonjour ${name},` : "Bonjour,"),
    body: (f) =>
      `Votre réservation chez <strong>${f.venue}</strong> pour ${people(f.party)} le <strong>${f.date}</strong> a été déplacée, comme demandé :`,
    previousTime: "Ancienne heure :",
    newTime: "Nouvelle heure :",
    calendarAttached: "L'invitation de calendrier mise à jour est jointe.",
    manageLink: "Voir ou gérer votre réservation",
    sms: (f) =>
      `${f.venue} : votre réservation du ${f.date} (${people(f.party)}) passe de ${f.previous} à ${f.next}.${f.url ? ` Gérez : ${f.url}` : ""}`,
  },
};
