import { describe, expect, it } from "vitest";
import type { FastifyReply } from "fastify";
import type { BookingRefusal } from "../services/booking-refusal.js";
import {
  PUBLIC_CONFIRM_VIEW,
  PUBLIC_HOLD_VIEW,
  sendBookingRefusal,
  sendPublicBookingRefusal,
} from "./booking-refusal.js";
import { AppError } from "@mbe/types";

function capture(refusal: BookingRefusal, view?: Parameters<typeof sendBookingRefusal>[2]) {
  let status = 0;
  let body: Record<string, unknown> = {};
  const reply = {
    code(n: number) {
      status = n;
      return this;
    },
    send(b: Record<string, unknown>) {
      body = b;
      return this;
    },
  } as unknown as FastifyReply;
  sendBookingRefusal(reply, refusal, view);
  return { status, body };
}

function capturePublic(refusal: BookingRefusal) {
  const reply = {} as FastifyReply;
  try {
    sendPublicBookingRefusal(reply, refusal);
    throw new Error("expected sendPublicBookingRefusal to throw");
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return error;
  }
}

describe("sendBookingRefusal (STAFF_VIEW, the default)", () => {
  it.each([
    ["invalid_request", { kind: "invalid_request", detail: "bad" }, 400, "bad"],
    ["unavailable", { kind: "unavailable", detail: "taken" }, 409, "taken"],
    ["party_does_not_fit", { kind: "party_does_not_fit", detail: "too big" }, 422, "too big"],
    [
      "table_not_in_venue",
      { kind: "table_not_in_venue" },
      403,
      "The requested table does not belong to this venue",
    ],
    ["venue_not_found", { kind: "venue_not_found" }, 404, "Venue not found"],
    ["reservation_not_found", { kind: "reservation_not_found" }, 404, "Reservation not found"],
    ["hold_not_found", { kind: "hold_not_found" }, 404, "Hold not found"],
    [
      "hold_session_mismatch",
      { kind: "hold_session_mismatch" },
      403,
      "Session ID does not match the hold",
    ],
    ["hold_expired", { kind: "hold_expired" }, 410, "Hold has expired"],
    [
      "member_required",
      { kind: "member_required" },
      409,
      "A valid member link for this email is required to book this time",
    ],
    [
      "member_cap_reached",
      { kind: "member_cap_reached" },
      409,
      "This member has reached the weekly limit for early bookings",
    ],
    [
      "member_suspended",
      { kind: "member_suspended" },
      409,
      "Early booking is paused for this member; please book in the public window",
    ],
  ] as const)("%s answers %d with its own detail sentence", (_name, refusal, status, detail) => {
    const out = capture(refusal as BookingRefusal);
    expect(out.status).toBe(status);
    expect(out.body.detail).toBe(detail);
  });

  it("waitlist_party_not_waiting carries its own problem type", () => {
    const out = capture({ kind: "waitlist_party_not_waiting" });
    expect(out.status).toBe(409);
    expect(out.body.type).toBe("urn:mbe:problem:waitlist-entry-not-waiting");
  });

  it("every other kind keeps the default about:blank type", () => {
    const out = capture({ kind: "hold_expired" });
    expect(out.status).toBe(410);
    expect(out.body.type).toBe("about:blank");
  });
});

describe("sendBookingRefusal with PUBLIC_HOLD_VIEW", () => {
  it.each([
    ["unavailable", { kind: "unavailable", detail: "taken" }],
    ["party_does_not_fit", { kind: "party_does_not_fit", detail: "too big" }],
    ["venue_not_found", { kind: "venue_not_found" }],
  ] as const)("%s always answers 409 'Slot Unavailable'", (_name, refusal) => {
    const out = capture(refusal as BookingRefusal, PUBLIC_HOLD_VIEW);
    expect(out.status).toBe(409);
    expect(out.body.title).toBe("Slot Unavailable");
  });
});

describe("sendBookingRefusal with PUBLIC_CONFIRM_VIEW", () => {
  it("member_required answers 403 'Member Link Required', not STAFF's 409", () => {
    const out = capture({ kind: "member_required" }, PUBLIC_CONFIRM_VIEW);
    expect(out.status).toBe(403);
    expect(out.body.title).toBe("Member Link Required");
  });

  it("member_cap_reached answers 422 'Early Booking Limit Reached', not STAFF's 409", () => {
    const out = capture({ kind: "member_cap_reached" }, PUBLIC_CONFIRM_VIEW);
    expect(out.status).toBe(422);
    expect(out.body.title).toBe("Early Booking Limit Reached");
    // The booking page words this one itself in the guest's language (#14783).
    expect(out.body.code).toBe("MEMBER_CAP_REACHED");
  });

  it("member_suspended answers 403 'Early Booking Paused', not STAFF's 409", () => {
    const out = capture({ kind: "member_suspended" }, PUBLIC_CONFIRM_VIEW);
    expect(out.status).toBe(403);
    expect(out.body.title).toBe("Early Booking Paused");
  });

  it("falls back to STAFF's answer for a kind it does not override", () => {
    const out = capture({ kind: "hold_expired" }, PUBLIC_CONFIRM_VIEW);
    expect(out.status).toBe(410);
    expect(out.body.title).toBe("Hold Expired");
  });
});

describe("sendPublicBookingRefusal", () => {
  it("hold_not_found throws the same 404 as hold_session_mismatch (no hold-id oracle)", () => {
    const notFound = capturePublic({ kind: "hold_not_found" });
    const mismatch = capturePublic({ kind: "hold_session_mismatch" });
    expect(notFound.httpStatus).toBe(404);
    expect(notFound.message).toBe("Hold not found.");
    expect(mismatch.httpStatus).toBe(404);
    expect(mismatch.message).toBe("Hold not found.");
  });

  it("hold_expired throws 410 with the EXPIRED code", () => {
    const error = capturePublic({ kind: "hold_expired" });
    expect(error.httpStatus).toBe(410);
    expect(error.code).toBe("EXPIRED");
  });

  it.each([
    ["unavailable", { kind: "unavailable", detail: "taken" }, "CONFLICT"],
    ["member_required", { kind: "member_required" }, "MEMBER_REQUIRED"],
    ["member_cap_reached", { kind: "member_cap_reached" }, "MEMBER_CAP_REACHED"],
    ["member_suspended", { kind: "member_suspended" }, "MEMBER_SUSPENDED"],
  ] as const)("%s throws 409 with the %s code", (_name, refusal, code) => {
    const error = capturePublic(refusal as BookingRefusal);
    expect(error.httpStatus).toBe(409);
    expect(error.code).toBe(code);
  });

  it("a kind with no PUBLIC_BOOKING_CODE entry still throws 409 with the generic CONFLICT code", () => {
    const error = capturePublic({ kind: "party_does_not_fit", detail: "too big" });
    expect(error.httpStatus).toBe(409);
    expect(error.code).toBe("CONFLICT");
  });
});
