import type { FastifyReply } from "fastify";
import { AppError, createProblemDetails, titleForStatus, type ProblemDetails } from "@mbe/types";
import { gateProblem } from "../services/assert-bookable.js";
import {
  refusalDetail,
  type BookingRefusal,
  type StaffRefusalCode,
} from "../services/booking-refusal.js";

/**
 * The one place a booking-write refusal becomes an HTTP answer. `STAFF` is the
 * table; the public routes differ on purpose, and each difference is named here.
 */

/** Problem `type` of the walk-in 409 for a waitlist party that is no longer waiting (#9606). */
const WAITLIST_ENTRY_NOT_WAITING_TYPE = "urn:mbe:problem:waitlist-entry-not-waiting";

type Kind = Exclude<BookingRefusal["kind"], "gate_rejected">;
type Answer = readonly [status: number, title: string];

const STAFF: Record<Kind, Answer> = {
  invalid_request: [400, "Bad Request"],
  unavailable: [409, "Conflict"],
  party_does_not_fit: [422, titleForStatus(422)],
  table_not_in_venue: [403, titleForStatus(403)],
  venue_not_found: [404, "Not Found"],
  reservation_not_found: [404, "Not Found"],
  waitlist_party_not_waiting: [409, "Conflict"],
  hold_not_found: [404, "Not Found"],
  hold_session_mismatch: [403, "Forbidden"],
  hold_expired: [410, "Hold Expired"],
  payment_required: [402, "Payment Required"],
  // The staff confirm cannot present a member token, and answers a plain conflict.
  member_required: [409, "Conflict"],
  member_cap_reached: [409, "Conflict"],
  member_suspended: [409, "Conflict"],
};

/** How one route family answers: what it says differently from `STAFF`. */
export type RefusalView = (kind: Kind) => Answer;

const STAFF_VIEW: RefusalView = (kind) => STAFF[kind];

/** The public hold create answers every non-gate refusal the same way. */
export const PUBLIC_HOLD_VIEW: RefusalView = () => [409, "Slot Unavailable"];

const PUBLIC_CONFIRM: Partial<Record<Kind, Answer>> = {
  member_required: [403, "Member Link Required"],
  member_cap_reached: [422, "Early Booking Limit Reached"],
  member_suspended: [403, "Early Booking Paused"],
};

export const PUBLIC_CONFIRM_VIEW: RefusalView = (kind) => PUBLIC_CONFIRM[kind] ?? STAFF[kind];

function staffCode(refusal: BookingRefusal): StaffRefusalCode | undefined {
  if (refusal.kind === "party_does_not_fit") return "party-does-not-fit";
  return refusal.kind === "unavailable" ? refusal.code : undefined;
}

/** The answer to a cancel or no-show that did not go through, as staff see it. */
export function staffFailureProblem(failure: {
  status: number;
  title: string;
  detail: string;
  code?: StaffRefusalCode;
}): ProblemDetails {
  const { status, title, detail, code } = failure;
  return createProblemDetails(
    status,
    title,
    detail,
    undefined,
    undefined,
    code ? { code } : undefined
  );
}

/** The 409 for a status change the booking can no longer make: a colleague got there first. */
export function transitionProblem(message: string): ProblemDetails {
  return staffFailureProblem({
    status: 409,
    title: "Conflict",
    detail: message,
    code: "booking-changed",
  });
}

function bookingProblem(refusal: BookingRefusal, view: RefusalView): ProblemDetails {
  if (refusal.kind === "gate_rejected") return gateProblem(refusal.rejection);
  const [status, title] = view(refusal.kind);
  const type =
    refusal.kind === "waitlist_party_not_waiting" ? WAITLIST_ENTRY_NOT_WAITING_TYPE : undefined;
  // The only public confirm refusal of its status the guest can do nothing about in the form.
  const publicCode =
    view === PUBLIC_CONFIRM_VIEW && refusal.kind === "member_cap_reached"
      ? PUBLIC_BOOKING_CODE.member_cap_reached
      : undefined;
  const code = view === STAFF_VIEW ? staffCode(refusal) : publicCode;
  const extensions = code ? { code } : undefined;
  return createProblemDetails(status, title, refusalDetail(refusal), type, undefined, extensions);
}

export function sendBookingRefusal(
  reply: FastifyReply,
  refusal: BookingRefusal,
  view: RefusalView = STAFF_VIEW
) {
  const problem = bookingProblem(refusal, view);
  return reply.code(problem.status).send(problem);
}

// One detail for "no such hold" and for "not your hold" alike. The hold id is a
// low-entropy, guessable cuid (see public-holds.ts), so any wording that told
// the two apart would be a hold-id oracle — an attacker could enumerate ids and
// learn which are live. Deliberately says nothing about sessions.
const HOLD_NOT_FOUND_DETAIL = "Hold not found.";

/** The `code` extension of the public booking route, per refusal the confirm can return. */
const PUBLIC_BOOKING_CODE: Partial<Record<Kind, string>> = {
  hold_expired: "EXPIRED",
  payment_required: "PAYMENT_REQUIRED",
  unavailable: "CONFLICT",
  member_required: "MEMBER_REQUIRED",
  member_cap_reached: "MEMBER_CAP_REACHED",
  member_suspended: "MEMBER_SUSPENDED",
};

/**
 * `POST /public/v1/venues/:slug/reservations` answers through the shared error
 * handler (title from the status, `code` and `instance` in the body), so its
 * non-gate refusals are thrown rather than sent.
 */
export function sendPublicBookingRefusal(reply: FastifyReply, refusal: BookingRefusal) {
  if (refusal.kind === "gate_rejected") return sendBookingRefusal(reply, refusal);
  // A hold the caller does not own answers exactly as one that does not exist.
  if (refusal.kind === "hold_not_found" || refusal.kind === "hold_session_mismatch") {
    throw new AppError("NOT_FOUND", 404, HOLD_NOT_FOUND_DETAIL);
  }
  const status =
    refusal.kind === "hold_expired" ? 410 : refusal.kind === "payment_required" ? 402 : 409;
  throw new AppError(
    PUBLIC_BOOKING_CODE[refusal.kind] ?? "CONFLICT",
    status,
    refusalDetail(refusal)
  );
}
