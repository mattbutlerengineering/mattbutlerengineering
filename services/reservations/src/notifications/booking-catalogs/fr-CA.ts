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
  thankYou: {
    subject: (venue) => `Merci de votre visite chez ${venue}!`,
    title: (venue) => `Merci de votre visite chez ${venue}`,
    heading: (name) => (name ? `Merci, ${name}!` : "Merci!"),
    visited: (venue, date) =>
      `Nous avons été ravis de vous recevoir chez <strong>${venue}</strong> le ${date}.`,
    seeYouAgain: "Au plaisir de vous revoir bientôt.",
    bookAgain: (venue) => `Réserver à nouveau chez ${venue}`,
    privateFeedback: "Parler de votre visite à l'équipe en privé",
    shareFeedback: (link) => `${link("Donnez votre avis")} : il nous aide à nous améliorer.`,
    unsubscribe: (link) => `${link("Ne plus recevoir")} de courriels après mes visites.`,
  },
  winBack: {
    subject: (name) => `Vous nous manquez, ${name}!`,
    hello: (name) => `Bonjour ${name},`,
    body: (venue) =>
      `Cela fait un moment que nous ne vous avons pas vu chez ${venue}. Nous serions ravis de vous recevoir à nouveau : réservez votre prochaine visite quand vous voulez.`,
    bookAgain: (venue) => `Réserver à nouveau chez ${venue}`,
    sms: ({ name, venue, url }) => [
      ...(name ? [`${name}, vous nous manquez chez ${venue}. Réservez à nouveau : ${url}`] : []),
      `Vous nous manquez chez ${venue}. Réservez à nouveau : ${url}`,
      `${venue} : ${url}`,
    ],
  },
};
