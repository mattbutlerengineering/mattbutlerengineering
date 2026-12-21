import { FORM_IDS, type FormId } from "./form-chat-adapter.js";

/**
 * The forms the global chat can open prefilled (#12620, #12942). The agent offers a button; a tap
 * sends the patch here and moves to the form's route, where the form opens (its URL intent) and
 * applies the patch through its own adapter. The chat never writes: the user saves in the form.
 *
 * Only forms that open from a URL intent and read this hand-off are registered. The rest (booking
 * rules, hours, special dates, close) join as each one wires `useFormOffer`.
 */
const RECORD_ID = /^[\w-]{1,64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface FormOfferInput {
  readonly id: string;
  readonly data: Readonly<Record<string, string>>;
  readonly focus?: { readonly kind: string; readonly id: string };
  readonly focusDate?: string;
}

function buildOfferPath(form: FormId, offer: FormOfferInput): string | null {
  const focusId = offer.focus && RECORD_ID.test(offer.focus.id) ? offer.focus.id : undefined;
  const date = offer.focusDate && CALENDAR_DATE.test(offer.focusDate) ? offer.focusDate : undefined;
  switch (form) {
    case "newReservation":
      return "/reservations?new=true";
    case "walkIn":
      return "/timeline?walkin=true";
    case "editReservation": {
      const params = new URLSearchParams();
      if (date) params.set("date", date);
      if (offer.focus?.kind === "reservation" && focusId) {
        params.set("selected", focusId);
        params.set("edit", "true");
      }
      const query = params.toString();
      return query ? `/timeline?${query}` : "/timeline";
    }
    case "guest": {
      if (offer.focus?.kind === "guest" && focusId) {
        return `/guests?guest=${encodeURIComponent(focusId)}`;
      }
      return "/guests";
    }
    default:
      return null;
  }
}

/** A tap that never reached its form must not prefill one opened by hand much later. */
export const FORM_OFFER_TTL_MS = 60_000;

interface PendingOffer {
  readonly form: FormId;
  readonly data: Readonly<Record<string, string>>;
  readonly at: number;
}

let pending: PendingOffer | null = null;

function isFormId(id: string): id is FormId {
  return (FORM_IDS as readonly string[]).includes(id);
}

/** Stores the patch for its form and navigates there. False (and nothing moves) for an unregistered form. */
export function openFormOffer(
  offer: FormOfferInput,
  navigate: (path: string) => void,
  now: number = Date.now()
): boolean {
  if (!isFormId(offer.id)) return false;
  const path = buildOfferPath(offer.id, offer);
  if (path === null) return false;
  pending = { form: offer.id, data: offer.data, at: now };
  navigate(path);
  return true;
}

/** The patch waiting for this form, once. A patch for another form, or an old one, is dropped. */
export function takeFormOffer(
  form: FormId,
  now: number = Date.now()
): Readonly<Record<string, string>> | null {
  const offer = pending;
  if (offer === null || offer.form !== form) return null;
  pending = null;
  return now - offer.at <= FORM_OFFER_TTL_MS ? offer.data : null;
}
