import { afterEach, describe, expect, it, vi } from "vitest";
import { FORM_OFFER_TTL_MS, openFormOffer, takeFormOffer } from "./form-offer.js";

afterEach(() => {
  // Drain whatever a test left behind so the next one starts clean.
  takeFormOffer("newReservation");
  takeFormOffer("walkIn");
  takeFormOffer("editReservation");
  takeFormOffer("guest");
});

describe("openFormOffer", () => {
  it("navigates to the form's route and hands the patch to that form once", () => {
    const navigate = vi.fn();
    const opened = openFormOffer({ id: "newReservation", data: { guestName: "Lee" } }, navigate);
    expect(opened).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/reservations?new=true");
    expect(takeFormOffer("newReservation")).toEqual({ guestName: "Lee" });
    expect(takeFormOffer("newReservation")).toBeNull();
  });

  it("opens the walk-in form on the timeline", () => {
    const navigate = vi.fn();
    openFormOffer({ id: "walkIn", data: { partySize: "2" } }, navigate);
    expect(navigate).toHaveBeenCalledWith("/timeline?walkin=true");
  });

  it("opens editReservation on the timeline with selected reservation and edit intent", () => {
    const navigate = vi.fn();
    const opened = openFormOffer(
      {
        id: "editReservation",
        data: { startTime: "20:00", notes: "Allergy" },
        focus: { kind: "reservation", id: "res_1" },
        focusDate: "2026-12-18",
      },
      navigate
    );
    expect(opened).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/timeline?date=2026-12-18&selected=res_1&edit=true");
    expect(takeFormOffer("editReservation")).toEqual({ startTime: "20:00", notes: "Allergy" });
  });

  it("opens guest form on the guests page with optional guest focus", () => {
    const navigate = vi.fn();
    const opened = openFormOffer(
      {
        id: "guest",
        data: { phone: "555-0142" },
        focus: { kind: "guest", id: "guest_42" },
      },
      navigate
    );
    expect(opened).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/guests?guest=guest_42");
    expect(takeFormOffer("guest")).toEqual({ phone: "555-0142" });
  });

  it("does nothing for a form that is not registered or not a form at all", () => {
    const navigate = vi.fn();
    expect(openFormOffer({ id: "bookingRules", data: { daysAhead: "14" } }, navigate)).toBe(false);
    expect(openFormOffer({ id: "nope", data: {} }, navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("takeFormOffer", () => {
  it("drops a patch meant for a different form", () => {
    openFormOffer({ id: "newReservation", data: { guestName: "Lee" } }, vi.fn());
    expect(takeFormOffer("walkIn")).toBeNull();
  });

  it("drops a patch nobody opened a form for in time", () => {
    const now = 1_000_000;
    openFormOffer({ id: "walkIn", data: { partySize: "2" } }, vi.fn(), now);
    expect(takeFormOffer("walkIn", now + FORM_OFFER_TTL_MS + 1)).toBeNull();
  });
});
