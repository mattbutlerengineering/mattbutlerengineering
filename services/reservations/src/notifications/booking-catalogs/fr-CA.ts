import type { BookingCatalog } from "./types.js";

const people = (size: number) => (size === 1 ? "1 personne" : `${size} personnes`);

const at = (venue: string | null) => (venue ? ` chez ${venue}` : "");

/** "Ana, votre table…", or "Votre table…" without a name or when a long one would not fit. */
const greeted = (name: string | null, text: string) => [
  ...(name ? [`${name}, ${text}`] : []),
  text.charAt(0).toUpperCase() + text.slice(1),
];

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
      `Cela fait un moment que nous n'avons pas eu le plaisir de vous recevoir chez ${venue}. Réservez votre prochaine visite quand vous voulez : nous serons ravis de vous revoir.`,
    bookAgain: (venue) => `Réserver à nouveau chez ${venue}`,
    sms: ({ name, venue, url }) => [
      ...(name ? [`${name}, vous nous manquez chez ${venue}. Réservez à nouveau : ${url}`] : []),
      `Vous nous manquez chez ${venue}. Réservez à nouveau : ${url}`,
      `${venue} : ${url}`,
    ],
  },
  waitlist: {
    addedSms: ({ name, venue, position, waitMinutes }) => {
      const wait =
        waitMinutes === null ? "attente non estimée" : `environ ${waitMinutes} min d'attente`;
      return greeted(
        name,
        `vous êtes en position ${position}${at(venue)}, ${wait}. Nous vous écrirons quand votre table sera prête.`
      );
    },
    movedSms: ({ name, venue, position, waitMinutes }) => {
      const wait = waitMinutes === null ? "" : `, environ ${waitMinutes} min`;
      return greeted(name, `vous êtes maintenant en position ${position}${at(venue)}${wait}.`);
    },
    readySms: ({ name, venue }) =>
      greeted(name, `votre table${at(venue)} est prête! Présentez-vous d'ici 5 minutes.`),
    readyEmail: {
      subject: (venue) => `Votre table ${venue ? `chez ${venue}` : "au restaurant"} est prête`,
      title: "Votre table est prête",
      heading: (venue) => `Votre table ${venue ? `chez ${venue}` : "au restaurant"} est prête`,
      hello: (name) => (name ? `Bonjour ${name},` : "Bonjour,"),
      body: "Présentez-vous à l'accueil dès maintenant : nous ne pouvons garder votre table que quelques minutes.",
    },
  },
  timeOfferSms: ({ name, venue, date, time, party, url }) => {
    const lead = name ? `${name}, une table s'est libérée` : "Une table s'est libérée";
    return [
      `${lead} chez ${venue} : ${date} à ${time}, ${people(party)}. Réservez d'ici 30 min : ${url}`,
      `${lead} chez ${venue} : ${date} à ${time}. Vous avez 30 min : ${url}`,
      `${venue}, ${date} à ${time} : ${url}`,
    ];
  },
  event: {
    subject: {
      proposal: (venue) => `Votre proposition d'événement de ${venue}`,
      confirmation: (venue) => `Votre événement chez ${venue} est confirmé`,
      reminder: (venue) => `Rappel : votre événement chez ${venue}`,
      declined: (venue) => `Votre demande d'événement chez ${venue}`,
    },
    hello: (name) => `Bonjour ${name},`,
    proposal: (f) =>
      `${f.venue} a préparé une proposition pour votre groupe de ${people(f.party)} le ${f.date}.`,
    proposalLink: "Voir la proposition et y répondre",
    proposalLinkNote: "Le lien fonctionne pendant 14 jours et vous est réservé.",
    confirmation: (f) =>
      `Votre événement chez ${f.venue} est confirmé pour ${people(f.party)} : ${f.date}${f.time ? ` à ${f.time}` : ""}.`,
    deposit: (amount) => `Nous avons reçu votre dépôt de ${amount}.`,
    depositTerms: (terms) =>
      terms
        ? `Si vous annulez tout l'événement au moins ${terms.freeHours} ${terms.freeHours === 1 ? "heure" : "heures"} avant son début, le dépôt vous est remboursé en entier. Si vous annulez plus tard, l'établissement peut garder ${terms.lateFee}. Si vous ne venez pas, il peut garder tout le dépôt.`
        : "Si vous annulez tout l'événement avant son début, le dépôt vous est remboursé en entier. Si vous ne venez pas, l'établissement peut le garder.",
    reminder: (f) =>
      `${f.venue} attend votre groupe de ${people(f.party)} : ${f.date}${f.time ? ` à ${f.time}` : ""}.`,
    declined: (f) =>
      `${f.venue} ne peut pas recevoir votre groupe de ${people(f.party)} le ${f.date}.`,
    toChange: (venue) => `Pour modifier quoi que ce soit, communiquez avec ${venue}.`,
  },
  slotAlert: {
    subject: (venue) => `Une table vient de se libérer chez ${venue}`,
    hello: (name) => `Bonjour ${name},`,
    opened: (f) =>
      `Bonne nouvelle! Une table pour ${people(f.party)} vient de se libérer chez <strong>${f.venue}</strong> : ${f.date} à ${f.time}.`,
    held: (minutes) =>
      `Nous vous gardons cette table pendant ${minutes} minutes. Terminez votre réservation avant la fin de ce délai :`,
    claim: "Réserver la table",
    sms: (f) =>
      `${f.venue} : une table pour ${people(f.party)} s'est libérée, ${f.date} à ${f.time}. Gardée ${f.minutes} min, réservez : ${f.url}`,
  },
};
