import type { Reservation } from "@mbe/types";
import { createProblemDetails } from "@mbe/types";

type ClosedReason = "cancelled" | "completed" | "over";

export type ManagePreambleResult =
  { ok: true; reservation: Reservation } | { ok: false; status: 409; reason: ClosedReason };

export const RESERVATION_OVER_DETAIL =
  "This reservation is over. To come again, make a new booking.";

/**
 * A booking stays CONFIRMED until staff close it, so its status alone does not say it is over.
 * Past its end a guest's cancel would count as a no-show, and a change would revive it.
 */
export function isReservationOver(reservation: Pick<Reservation, "endTime">): boolean {
  return new Date(reservation.endTime).getTime() <= Date.now();
}

/**
 * Shared terminal-state guard for the manage-token routes (cancel, modify).
 * The reservation itself is loaded once by `manageTokenScoped`; both routes
 * then need the same 409 if CANCELLED, COMPLETED or past its end, and only the
 * reply body text differs, which callers supply by switching on `reason`.
 */
export function guardManageState(reservation: Reservation): ManagePreambleResult {
  if (reservation.status === "CANCELLED") {
    return { ok: false, status: 409, reason: "cancelled" };
  }
  if (reservation.status === "COMPLETED") {
    return { ok: false, status: 409, reason: "completed" };
  }
  if (isReservationOver(reservation)) {
    return { ok: false, status: 409, reason: "over" };
  }
  return { ok: true, reservation };
}

/** Which manage-token operation is translating a failed preamble into a problem body. */
export type ManageAction = "cancel" | "modify";

interface ProblemMessage {
  title: string;
  detail: string;
  code: string;
}

const NOT_FOUND_MESSAGE: ProblemMessage = {
  title: "Reservation Not Found",
  detail: "Reservation not found",
  code: "RESERVATION_NOT_FOUND",
};

/**
 * Cancel and modify use the same 409 codes for "cancelled"/"completed" but
 * different guest-facing copy (e.g. cancel treats "already cancelled" as
 * near-idempotent, modify treats it as blocked) — keyed by action.
 */
const ACTION_MESSAGES: Record<ManageAction, Record<ClosedReason, ProblemMessage>> = {
  cancel: {
    cancelled: {
      title: "Already Cancelled",
      detail: "This reservation is already cancelled",
      code: "RESERVATION_ALREADY_CANCELLED",
    },
    completed: {
      title: "Cannot Cancel",
      detail: "Cannot cancel a completed reservation",
      code: "RESERVATION_ALREADY_COMPLETED",
    },
    over: {
      title: "Cannot Cancel",
      detail: RESERVATION_OVER_DETAIL,
      code: "RESERVATION_OVER",
    },
  },
  modify: {
    cancelled: {
      title: "Cannot Modify",
      detail: "Cannot modify a cancelled reservation",
      code: "RESERVATION_ALREADY_CANCELLED",
    },
    completed: {
      title: "Cannot Modify",
      detail: "Cannot modify a completed reservation",
      code: "RESERVATION_ALREADY_COMPLETED",
    },
    over: {
      title: "Cannot Modify",
      detail: RESERVATION_OVER_DETAIL,
      code: "RESERVATION_OVER",
    },
  },
};

function problemFromMessage(status: number, message: ProblemMessage) {
  return createProblemDetails(status, message.title, message.detail, "about:blank", undefined, {
    code: message.code,
  });
}

/** Shared 404 for "reservation not found" — used directly by the GET manage route. */
export function reservationNotFoundProblem(): ReturnType<typeof createProblemDetails> {
  return problemFromMessage(404, NOT_FOUND_MESSAGE);
}

/**
 * Translates a failed guardManageState() result into an RFC-7807
 * problem-details body, built on createProblemDetails. `action` selects the
 * cancel- vs modify-specific copy for the cancelled/completed cases.
 */
export function manageProblemDetails(
  preamble: Extract<ManagePreambleResult, { ok: false }>,
  action: ManageAction
): ReturnType<typeof createProblemDetails> {
  return problemFromMessage(preamble.status, ACTION_MESSAGES[action][preamble.reason]);
}
