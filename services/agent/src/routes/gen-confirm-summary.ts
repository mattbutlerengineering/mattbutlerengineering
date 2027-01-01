import type { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import type { WriteOutcome } from "./gen-write-outcome.js";

type ConfirmSummaryLocale = "en-US" | "es-MX" | "fr-CA";

type WriteToolName = (typeof GEN_WRITE_TOOL_NAMES)[number];

/** Normalizes any BCP 47 locale tag to one of the three supported summary locales. */
function resolveConfirmLocale(locale: string | undefined): ConfirmSummaryLocale {
  if (!locale) return "en-US";
  const lower = locale.toLowerCase();
  if (lower.startsWith("es")) return "es-MX";
  if (lower.startsWith("fr")) return "fr-CA";
  return "en-US";
}

const TABLE_STATUS_LABELS: Readonly<
  Record<ConfirmSummaryLocale, Readonly<Record<string, string>>>
> = {
  "en-US": {
    AVAILABLE: "available",
    OCCUPIED: "seated",
    DIRTY: "needs bussing",
    READY: "ready",
  },
  "es-MX": {
    AVAILABLE: "disponible",
    OCCUPIED: "ocupada",
    DIRTY: "por limpiar",
    READY: "lista",
  },
  "fr-CA": {
    AVAILABLE: "disponible",
    OCCUPIED: "occupée",
    DIRTY: "à desservir",
    READY: "prête",
  },
};

const SAVED_MESSAGES: Readonly<
  Record<ConfirmSummaryLocale, Readonly<Record<WriteToolName, string>>>
> = {
  "en-US": {
    create_reservation: "Reservation created.",
    modify_reservation: "Reservation updated.",
    cancel_reservation: "Reservation cancelled.",
    seat_walk_in: "Walk-in party seated.",
    update_table_status: "Table status updated.",
    change_tonight_availability: "Tonight's availability updated.",
    end_tonight_change: "Tonight's change ended.",
    undo_availability_change: "Availability change undone.",
    close_dates: "Dates closed.",
    set_special_hours: "Special hours saved.",
    reopen_closure: "Closure reopened.",
    close_repeating_days: "Repeating closure saved.",
    set_regular_hours: "Regular hours updated.",
    pause_online_booking: "Online booking paused.",
    resume_online_booking: "Online booking resumed.",
    pause_tables: "Tables paused.",
    resume_tables: "Tables resumed.",
    update_venue_settings: "Venue settings updated.",
    update_venue_profile: "Venue profile updated.",
    add_guest: "Guest added.",
    update_guest: "Guest updated.",
    add_guest_note: "Guest note saved.",
    send_win_back: "Win-back message sent.",
    add_to_waitlist: "Added to the waitlist.",
    notify_waitlist_party: "Waitlist party notified.",
    seat_waitlist_party: "Waitlist party seated.",
    remove_from_waitlist: "Removed from the waitlist.",
    set_menu_item_availability: "Menu item availability updated.",
    update_menu_item: "Menu item updated.",
    create_menu: "Menu created.",
    reorder_menu_sections: "Menu sections reordered.",
    reorder_menu_items: "Menu items reordered.",
    activate_floor_plan: "Floor plan activated.",
    seat_reservation: "Reservation seated.",
    mark_no_show: "Reservation marked as no-show.",
    approve_autopilot_move: "Suggested move applied.",
    send_recovery_reply:
      "Recovery reply recorded on the case. It has not been delivered: send it to the guest yourself.",
  },
  "es-MX": {
    create_reservation: "Reservación creada.",
    modify_reservation: "Reservación actualizada.",
    cancel_reservation: "Reservación cancelada.",
    seat_walk_in: "Grupo sin reservación sentado.",
    update_table_status: "Estado de la mesa actualizado.",
    change_tonight_availability: "Disponibilidad de esta noche actualizada.",
    end_tonight_change: "Cambio de esta noche finalizado.",
    undo_availability_change: "Cambio de disponibilidad deshecho.",
    close_dates: "Fechas cerradas.",
    set_special_hours: "Horario especial guardado.",
    reopen_closure: "Cierre reabierto.",
    close_repeating_days: "Cierre recurrente guardado.",
    set_regular_hours: "Horario habitual actualizado.",
    pause_online_booking: "Reservas en línea pausadas.",
    resume_online_booking: "Reservas en línea reanudadas.",
    pause_tables: "Mesas pausadas.",
    resume_tables: "Mesas reanudadas.",
    update_venue_settings: "Configuración del local actualizada.",
    update_venue_profile: "Perfil del local actualizado.",
    add_guest: "Cliente agregado.",
    update_guest: "Cliente actualizado.",
    add_guest_note: "Nota del cliente guardada.",
    send_win_back: "Mensaje de reactivación enviado.",
    add_to_waitlist: "Agregado a la lista de espera.",
    notify_waitlist_party: "Aviso enviado al grupo en lista de espera.",
    seat_waitlist_party: "Grupo de lista de espera sentado.",
    remove_from_waitlist: "Eliminado de la lista de espera.",
    set_menu_item_availability: "Disponibilidad del platillo actualizada.",
    update_menu_item: "Platillo actualizado.",
    create_menu: "Menú creado.",
    reorder_menu_sections: "Secciones del menú reordenadas.",
    reorder_menu_items: "Platillos del menú reordenados.",
    activate_floor_plan: "Plano de mesas activado.",
    seat_reservation: "Reservación sentada.",
    mark_no_show: "Reservación marcada como no presentado.",
    approve_autopilot_move: "Cambio sugerido aplicado.",
    send_recovery_reply:
      "Respuesta de recuperación registrada en el caso. Aún no se ha entregado: envíala tú al huésped.",
  },
  "fr-CA": {
    create_reservation: "Réservation créée.",
    modify_reservation: "Réservation mise à jour.",
    cancel_reservation: "Réservation annulée.",
    seat_walk_in: "Clients sans réservation installés.",
    update_table_status: "Statut de la table mis à jour.",
    change_tonight_availability: "Disponibilité de ce soir mise à jour.",
    end_tonight_change: "Changement de ce soir terminé.",
    undo_availability_change: "Changement de disponibilité annulé.",
    close_dates: "Dates fermées.",
    set_special_hours: "Horaire spécial enregistré.",
    reopen_closure: "Fermeture rouverte.",
    close_repeating_days: "Fermeture récurrente enregistrée.",
    set_regular_hours: "Horaire habituel mis à jour.",
    pause_online_booking: "Réservations en ligne mises en pause.",
    resume_online_booking: "Réservations en ligne reprises.",
    pause_tables: "Tables mises en pause.",
    resume_tables: "Tables remises en service.",
    update_venue_settings: "Paramètres de l’établissement mis à jour.",
    update_venue_profile: "Profil de l’établissement mis à jour.",
    add_guest: "Client ajouté.",
    update_guest: "Client mis à jour.",
    add_guest_note: "Note client enregistrée.",
    send_win_back: "Message de relance envoyé.",
    add_to_waitlist: "Ajouté à la liste d’attente.",
    notify_waitlist_party: "Groupe sur la liste d’attente avisé.",
    seat_waitlist_party: "Groupe de la liste d’attente installé.",
    remove_from_waitlist: "Retiré de la liste d’attente.",
    set_menu_item_availability: "Disponibilité de l’article mise à jour.",
    update_menu_item: "Article du menu mis à jour.",
    create_menu: "Menu créé.",
    reorder_menu_sections: "Sections du menu réorganisées.",
    reorder_menu_items: "Articles du menu réorganisés.",
    activate_floor_plan: "Plan de salle activé.",
    seat_reservation: "Réservation installée.",
    mark_no_show: "Réservation marquée comme absence.",
    approve_autopilot_move: "Déplacement suggéré appliqué.",
    send_recovery_reply:
      "Réponse de récupération enregistrée au dossier. Elle n’a pas été transmise : envoyez-la vous-même au client.",
  },
};

const UNCHANGED_MESSAGES: Readonly<Record<ConfirmSummaryLocale, string>> = {
  "en-US": "No changes were needed.",
  "es-MX": "No fue necesario hacer cambios.",
  "fr-CA": "Aucune modification n’était nécessaire.",
};

const FAILED_MESSAGES: Readonly<Record<ConfirmSummaryLocale, string>> = {
  "en-US": "Couldn't complete that change. Nothing was saved.",
  "es-MX": "No se pudo completar ese cambio. No se guardó nada.",
  "fr-CA": "Impossible d’effectuer cette modification. Rien n’a été enregistré.",
};

/**
 * How send_recovery_reply names its saved first step. A failure carrying it, refused or
 * unsure, happened after the deposit was released: never say "nothing was saved".
 */
export const DEPOSIT_RELEASE_SAVED = "The deposit release (retry without refundDeposit)";

/** What the host reads for such a failure. */
const DEPOSIT_RELEASED_MESSAGES: Readonly<Record<ConfirmSummaryLocale, string>> = {
  "en-US": "The deposit was released, but the reply may not be recorded. Check the recovery case.",
  "es-MX":
    "El depósito se liberó, pero es posible que la respuesta no se haya registrado. Revisa el caso.",
  "fr-CA":
    "Le dépôt a été libéré, mais la réponse n’est peut-être pas enregistrée. Vérifiez le dossier.",
};

const UNSURE_MESSAGES: Readonly<Record<ConfirmSummaryLocale, string>> = {
  "en-US": "Couldn't confirm the change was saved. Check the current state before trying again.",
  "es-MX":
    "No se pudo confirmar si el cambio se guardó. Revisa el estado actual antes de intentarlo de nuevo.",
  "fr-CA": "Impossible de confirmer l’enregistrement. Vérifiez l’état actuel avant de réessayer.",
};

const CONTACT_TAKEN_MESSAGES: Readonly<Record<ConfirmSummaryLocale, (owner: string) => string>> = {
  "en-US": (owner) => `No guest was added: that phone or email is ${owner}'s. Try a different one.`,
  "es-MX": (owner) =>
    `No se agregó el cliente: ese teléfono o correo es de ${owner}. Prueba con otro.`,
  "fr-CA": (owner) =>
    `Aucun client ajouté : ce téléphone ou ce courriel appartient à ${owner}. Essayez-en un autre.`,
};

/** Follows a saved move past the deposit's card hold, worded as the Timeline does (#15017). */
const DEPOSIT_MAY_LAPSE_MESSAGES: Readonly<Record<ConfirmSummaryLocale, string>> = {
  "en-US":
    "Its deposit may not last to the new date: a card hold lasts about 7 days, so a no-show may not be chargeable by then. If you need a deposit, the guest has to book the new date online.",
  "es-MX":
    "Su depósito podría no durar hasta la nueva fecha: la retención en una tarjeta dura unos 7 días, así que quizá para entonces no se pueda cobrar si no se presenta. Si necesitas un depósito, el cliente debe reservar la nueva fecha en línea.",
  "fr-CA":
    "Son dépôt pourrait ne pas durer jusqu’à la nouvelle date : une retenue sur carte dure environ 7 jours; d’ici là, une absence pourrait ne plus être facturable. Si vous avez besoin d’un dépôt, le client doit réserver la nouvelle date en ligne.",
};

export interface FormatConfirmSummaryInput {
  readonly toolName: WriteToolName;
  readonly toolInput: Readonly<Record<string, unknown>>;
  readonly result: unknown;
  readonly locale?: string | undefined;
  readonly outcome?: WriteOutcome | undefined;
  readonly failed?: boolean | undefined;
  readonly unsure?: boolean | undefined;
  readonly unchanged?: boolean | undefined;
}

function stringProp(obj: unknown, key: string): string | undefined {
  if (typeof obj !== "object" || obj === null) return undefined;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "string" && val.trim() !== "" ? val.trim() : undefined;
}

/**
 * Deterministic, zero-LLM confirmation summary localized for en-US, es-MX, and fr-CA (#12940).
 */
export function formatConfirmSummary({
  toolName,
  toolInput,
  result,
  locale,
  failed,
  unsure,
  unchanged,
}: FormatConfirmSummaryInput): string {
  const lang = resolveConfirmLocale(locale);

  if (failed) {
    if (stringProp(result, "error")?.includes(DEPOSIT_RELEASE_SAVED)) {
      return DEPOSIT_RELEASED_MESSAGES[lang];
    }
    if (unsure) return UNSURE_MESSAGES[lang];
    const errorDetail = stringProp(result, "error");
    if (lang === "en-US" && errorDetail) return errorDetail;
    return FAILED_MESSAGES[lang];
  }

  // Nothing was added, and staff need to know whose contact it is (#14821).
  if (toolName === "add_guest" && unchanged) {
    const owner = stringProp((result as { guest?: unknown } | null)?.guest, "name");
    if (owner) return CONTACT_TAKEN_MESSAGES[lang](owner);
  }

  if (unchanged) {
    return UNCHANGED_MESSAGES[lang];
  }

  if (
    toolName === "modify_reservation" &&
    stringProp(result, "warningCode") === "DEPOSIT_WOULD_EXPIRE"
  ) {
    return `${SAVED_MESSAGES[lang][toolName]} ${DEPOSIT_MAY_LAPSE_MESSAGES[lang]}`;
  }

  if (toolName === "update_table_status") {
    const tableRef = stringProp(toolInput, "table");
    const status = stringProp(toolInput, "status");
    const statusLabel = status ? (TABLE_STATUS_LABELS[lang][status] ?? status.toLowerCase()) : null;
    if (tableRef && statusLabel) {
      if (lang === "es-MX") return `Mesa ${tableRef} actualizada a ${statusLabel}.`;
      if (lang === "fr-CA") return `Table ${tableRef} mise à jour (${statusLabel}).`;
      return `Updated table ${tableRef} to ${statusLabel}.`;
    }
  }

  if (toolName === "create_reservation") {
    const guestName = stringProp(toolInput, "guestName");
    if (guestName) {
      if (lang === "es-MX") return `Reservación creada para ${guestName}.`;
      if (lang === "fr-CA") return `Réservation créée pour ${guestName}.`;
      return `Reservation created for ${guestName}.`;
    }
  }

  return SAVED_MESSAGES[lang][toolName];
}
