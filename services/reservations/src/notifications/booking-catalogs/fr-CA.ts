import type { BookingCatalog } from "./types.js";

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
  party: (size) => (size === 1 ? "1 personne" : `${size} personnes`),
  manageLink: "Modifier ou annuler",
  calendar: {
    summary: (venue) => `Réservation chez ${venue}`,
    cancelledSummary: (venue) => `ANNULÉE : Réservation chez ${venue}`,
    guest: (name) => `Au nom de : ${name}`,
  },
};
