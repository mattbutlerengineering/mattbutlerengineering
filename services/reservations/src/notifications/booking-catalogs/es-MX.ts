import type { BookingCatalog } from "./types.js";

const people = (size: number) => (size === 1 ? "1 persona" : `${size} personas`);

const at = (venue: string | null) => (venue ? ` en ${venue}` : "");

/** "Ana, tu mesa…", or "Tu mesa…" without a name or when a long one would not fit. */
const greeted = (name: string | null, text: string) => [
  ...(name ? [`${name}, ${text}`] : []),
  text.replace(/\p{L}/u, (letter) => letter.toUpperCase()),
];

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
  thankYou: {
    subject: (venue) => `¡Gracias por visitar ${venue}!`,
    title: (venue) => `Gracias por visitar ${venue}`,
    heading: (name) => (name ? `¡Gracias, ${name}!` : "¡Gracias!"),
    visited: (venue, date) => `Fue un gusto recibirte en <strong>${venue}</strong> el ${date}.`,
    seeYouAgain: "Esperamos verte pronto de nuevo.",
    bookAgain: (venue) => `Volver a reservar en ${venue}`,
    privateFeedback: "Cuéntale al equipo en privado sobre tu visita",
    shareFeedback: (link) => `${link("Comparte tu opinión")}: nos ayuda a mejorar.`,
    unsubscribe: (link) => `${link("Dejar de recibir")} correos después de mis visitas.`,
  },
  winBack: {
    subject: (name) => `¡Te extrañamos, ${name}!`,
    hello: (name) => `Hola, ${name}:`,
    body: (venue) =>
      `Hace tiempo que no te vemos en ${venue}. Nos encantaría recibirte de nuevo: reserva tu próxima visita cuando quieras.`,
    bookAgain: (venue) => `Volver a reservar en ${venue}`,
    sms: ({ name, venue, url }) => [
      ...(name ? [`${name}, te extrañamos en ${venue}. Vuelve a reservar: ${url}`] : []),
      `Te extrañamos en ${venue}. Vuelve a reservar: ${url}`,
      `${venue}: ${url}`,
    ],
  },
  waitlist: {
    addedSms: ({ name, venue, position, waitMinutes }) => {
      const wait =
        waitMinutes === null ? "sin tiempo estimado" : `espera aprox. de ${waitMinutes} min`;
      return greeted(
        name,
        `tienes el lugar ${position} en la fila${at(venue)}, ${wait}. Te escribiremos cuando tu mesa esté lista.`
      );
    },
    movedSms: ({ name, venue, position, waitMinutes }) => {
      const wait = waitMinutes === null ? "" : `, aprox. ${waitMinutes} min`;
      return greeted(name, `ahora tienes el lugar ${position} en la fila${at(venue)}${wait}.`);
    },
    readySms: ({ name, venue }) =>
      greeted(name, `¡tu mesa${at(venue)} está lista! Preséntate en los próximos 5 minutos.`),
    readyEmail: {
      subject: (venue) => `Tu mesa en ${venue ?? "el restaurante"} está lista`,
      title: "Tu mesa está lista",
      heading: (venue) => `Tu mesa en ${venue ?? "el restaurante"} está lista`,
      hello: (name) => (name ? `Hola, ${name}:` : "Hola:"),
      body: "Preséntate en la entrada ahora: solo podemos guardar tu mesa unos minutos.",
    },
  },
  timeOfferSms: ({ name, venue, date, time, party, url }) => {
    const lead = name ? `${name}, hay` : "Hay";
    return [
      `${lead} una mesa libre en ${venue}: ${date}, ${time}, ${people(party)}. Resérvala en 30 min: ${url}`,
      `${lead} una mesa libre en ${venue}: ${date}, ${time}. Tienes 30 min: ${url}`,
      `${venue}, ${date}, ${time}: ${url}`,
    ];
  },
  event: {
    subject: {
      proposal: (venue) => `Tu propuesta de evento de ${venue}`,
      confirmation: (venue) => `Tu evento en ${venue} está confirmado`,
      reminder: (venue) => `Recordatorio: tu evento en ${venue}`,
      declined: (venue) => `Tu solicitud de evento en ${venue}`,
    },
    hello: (name) => `Hola, ${name}:`,
    proposal: (f) =>
      `${f.venue} preparó una propuesta para tu grupo de ${people(f.party)} el ${f.date}.`,
    proposalLink: "Ver y responder tu propuesta",
    proposalLinkNote: "El enlace funciona durante 14 días y es solo para ti.",
    confirmation: (f) =>
      `Tu evento en ${f.venue} está confirmado para ${people(f.party)}: ${f.date}${f.time ? `, ${f.time}` : ""}.`,
    deposit: (amount) => `Recibimos tu depósito de ${amount}.`,
    depositTerms: (terms) =>
      terms
        ? `Si cancelas todo el evento al menos ${terms.freeHours} ${terms.freeHours === 1 ? "hora" : "horas"} antes de que empiece, se te devuelve todo el depósito. Si cancelas después, el establecimiento puede quedarse con ${terms.lateFee}. Si no vienes, puede quedarse con todo el depósito.`
        : "Si cancelas todo el evento antes de que empiece, se te devuelve todo el depósito. Si no vienes, el establecimiento puede quedarse con él.",
    reminder: (f) =>
      `${f.venue} espera a tu grupo de ${people(f.party)}: ${f.date}${f.time ? `, ${f.time}` : ""}.`,
    declined: (f) => `${f.venue} no puede recibir a tu grupo de ${people(f.party)} el ${f.date}.`,
    toChange: (venue) => `Para cambiar algo, comunícate con ${venue}.`,
  },
  slotAlert: {
    subject: (venue) => `Se liberó una mesa en ${venue}`,
    hello: (name) => `Hola, ${name}:`,
    opened: (f) =>
      `¡Buenas noticias! Se liberó una mesa para ${people(f.party)} en <strong>${f.venue}</strong>: ${f.date}, ${f.time}.`,
    held: (minutes) =>
      `Te guardamos esta mesa durante ${minutes} minutos. Completa tu reservación antes de que se libere:`,
    claim: "Reservar la mesa",
    sms: (f) =>
      `${f.venue}: hay una mesa libre para ${people(f.party)}, ${f.date}, ${f.time}. Te la guardamos ${f.minutes} min, resérvala: ${f.url}`,
  },
};
